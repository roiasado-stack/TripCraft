/**
 * Quality eval for AI itineraries and suggestions (approvals #140,
 * docs/plans/2026-12-16-generate-evals.md). Runs the live prompt
 * (supabase/functions/generate/prompt.ts) with the request the function sends,
 * changing only the model. Never touches a database.
 *
 *   npm run evals:generate              # free: builds every prompt, prints sizes and worst case
 *   npm run evals:generate -- --report  # free: the table again, from the saved runs
 *   npm run evals:generate -- --paid    # PAID. Continues where the last run stopped; stops at $5 in total
 *
 * The $5 covers every invocation that shares this results/ folder: each call writes its
 * hold to results/ledger.jsonl before it is sent and its real cost after, a hold that never
 * settled counts in full, and run.lock keeps two runs from each spending it. Deleting
 * results/ or running from another checkout starts a new count; only a spend limit in the
 * Anthropic Console stops that.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { tripDays } from "../../supabase/functions/generate/bookings.ts";
import { MAX_TOKENS, PAID_CALL_TIMEOUT_MS } from "../../supabase/functions/generate/cost-hold.ts";
import { clipToWindow } from "../../supabase/functions/generate/day-window.ts";
import { extractJson } from "../../supabase/functions/generate/json-extract.ts";
import { type Body, type ExistingRow, buildPrompt } from "../../supabase/functions/generate/prompt.ts";
import { type DayWindow, itineraryCalls } from "../../src/lib/itinerary-windows.ts";
import { Budget, costUsd, ledgerTotal, worstCaseUsd } from "./budget.ts";
import { type Call, type HardFailures, type Item, checkItinerary, checkSuggestions, farItems, hardCount, shabbatItems, toItem } from "./checks.ts";
import { FIXTURES, type GenerateFixture } from "./fixtures.ts";

const LIMIT_USD = 5;
const CONCURRENCY = 3;
const TIME_ZONE = "Asia/Jerusalem";
export const CURRENT = "claude-sonnet-5";
export const CHEAP = "claude-haiku-5-5";
const NEWER = "claude-sonnet-5-5";

const RESULTS = path.join(path.dirname(fileURLToPath(import.meta.url)), "results");
const LEDGER = path.join(RESULTS, "ledger.jsonl");
const RUNS = path.join(RESULTS, "runs");
const LOCK = path.join(RESULTS, "run.lock");

type Job = { kind: "itinerary" | "suggestions"; fixture: GenerateFixture; model: string; run: number };
export type RunRecord = {
  kind: Job["kind"];
  fixture: string;
  model: string;
  run: number;
  hard: HardFailures;
  soft: { shabbat?: string[]; far?: string[]; itemCount: number };
  items: Item[] | unknown[];
  calls: { ms: number; inputTokens: number; outputTokens: number; costUsd: number; stopReason: string | null; error?: string; text: string }[];
};

/** The comparison Roi rates goes first, so a budget stop still leaves usable pairs. */
function jobs(): Job[] {
  const out: Job[] = [];
  const add = (kind: Job["kind"], models: string[], runs: number[]) => {
    for (const run of runs) for (const fixture of FIXTURES) for (const model of models) out.push({ kind, fixture, model, run });
  };
  add("itinerary", [CURRENT, CHEAP], [1, 2, 3]);
  add("suggestions", [CURRENT, CHEAP], [1]);
  add("itinerary", [NEWER], [1, 2, 3]);
  add("suggestions", [NEWER], [1]);
  return out;
}

const jobId = (j: Job) => `${j.kind}__${j.fixture.id}__${j.model}__${j.run}`;
const bodyOf = (f: GenerateFixture, kind: Job["kind"]): Body => ({ trip_id: "eval", kind, trip: f.trip, participants: f.participants, time_zone: TIME_ZONE });

function spentSoFar(): number {
  if (fs.existsSync(LEDGER)) return ledgerTotal(fs.readFileSync(LEDGER, "utf8"));
  if (readRuns().length) throw new Error("results/runs has paid runs but results/ledger.jsonl is missing: restore it before spending more.");
  return 0;
}

class BudgetStop extends Error {}

/** Refused before the model started, so nothing is billed. Every other failure counts at its worst case. */
const UNBILLED = new Set([400, 401, 403, 404, 413, 429]);
const MAX_ATTEMPTS = 3;

/**
 * One answer. Only a real timeout is the model's failure (production cuts it off at the
 * same limit); a rate limit, an overload or a dropped connection is retried, each try
 * with its own hold, and then stops the eval instead of being scored against the model.
 */
async function callModel(client: Anthropic, budget: Budget, model: string, prompt: string) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await tryModel(client, budget, model, prompt);
    } catch (e) {
      const status = e instanceof Anthropic.APIError ? e.status : undefined;
      const transient = e instanceof Anthropic.APIConnectionError || status === 429 || (status !== undefined && status >= 500);
      if (!transient || attempt === MAX_ATTEMPTS) throw e;
      console.warn(`${model}: ${status ?? "connection"} error, trying again`);
      await new Promise((r) => setTimeout(r, 20_000 * attempt));
    }
  }
}

async function tryModel(client: Anthropic, budget: Budget, model: string, prompt: string) {
  const worst = worstCaseUsd(model, prompt, MAX_TOKENS);
  while (!budget.tryReserve(worst)) {
    if (!budget.busy) throw new BudgetStop(`$${budget.spent.toFixed(2)} spent; the next call could pass $${LIMIT_USD}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  const id = crypto.randomUUID();
  const start = Date.now();
  let actual: number | null = null;
  try {
    fs.appendFileSync(LEDGER, `${JSON.stringify({ id, model, hold: worst })}\n`);
    // Exactly what generate/index.ts sends for these kinds, apart from the model.
    const res = await client.messages.create({ model, max_tokens: MAX_TOKENS, messages: [{ role: "user", content: prompt }] });
    const u = res.usage;
    const input = u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
    actual = costUsd(model, input, u.output_tokens);
    const text = res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
    return { ms: Date.now() - start, inputTokens: input, outputTokens: u.output_tokens, costUsd: actual, stopReason: res.stop_reason as string | null, text };
  } catch (e) {
    if (e instanceof Anthropic.APIConnectionTimeoutError) {
      return { ms: Date.now() - start, inputTokens: 0, outputTokens: 0, costUsd: worst, stopReason: null, text: "", error: "timeout" };
    }
    if (e instanceof Anthropic.APIError && e.status !== undefined && UNBILLED.has(e.status)) actual = 0;
    throw e;
  } finally {
    const counted = budget.settle(worst, actual);
    fs.appendFileSync(LEDGER, `${JSON.stringify({ id, cost: counted })}\n`);
  }
}

async function runJob(client: Anthropic, budget: Budget, job: Job): Promise<RunRecord> {
  const f = job.fixture;
  const body = bodyOf(f, job.kind);
  const bookings = { stays: f.stays, flights: job.kind === "itinerary" ? f.flights : [] };
  const base = { kind: job.kind, fixture: f.id, model: job.model, run: job.run };

  if (job.kind === "suggestions") {
    const call = await callModel(client, budget, job.model, buildPrompt(body, [], bookings));
    const parsed = extractJson(call.text);
    const items = (Array.isArray(parsed?.items) ? parsed.items : []) as { title: string; description: string | null; tags?: unknown }[];
    const titles = items.map((i) => ({ ...i, title: String(i.title ?? ""), description: i.description ? String(i.description) : null }));
    const hard = checkSuggestions({ stopReason: call.stopReason, timedOut: !!call.error, parsed: items.length > 0, titles });
    return { ...base, hard, soft: { itemCount: items.length }, items, calls: [call] };
  }

  const days = tripDays(f.trip.start_date, f.trip.end_date, f.flights, TIME_ZONE);
  const score = () => checkItinerary({ calls: checked, existing: f.existing, flights: f.flights, tripDays: days });
  const windows = itineraryCalls(f.trip.start_date, f.trip.end_date, f.flights, f.existing.map((r) => r.day_date!), TIME_ZONE);
  const calls: RunRecord["calls"] = [];
  const checked: Call[] = [];
  // One after the other, as the app does: each window sees what the earlier ones saved, which is
  // only the rows that survive the function's date, flight and duplicate filters.
  for (const w of windows) {
    const saved = score().finalItems.map((i) => ({ title: i.title, image_url: null, day_date: i.day_date, start_time: i.start_time, category: i.category }));
    const existing: ExistingRow[] = [...f.existing, ...saved];
    const call = await callModel(client, budget, job.model, buildPrompt(body, existing, bookings, w));
    calls.push(call);
    const parsed = extractJson(call.text);
    const items = (Array.isArray(parsed?.items) ? parsed.items : []).map(toItem);
    checked.push({ days: clipToWindow(days, f.trip.start_date, w as DayWindow | null), stopReason: call.stopReason, timedOut: !!call.error, items, parsed: items.length > 0 });
  }
  const { hard, finalItems } = score();
  return { ...base, hard, soft: { shabbat: shabbatItems(finalItems, f.shabbat), far: farItems(finalItems, f.stops), itemCount: finalItems.length }, items: finalItems, calls };
}

export function readRuns(): RunRecord[] {
  if (!fs.existsSync(RUNS)) return [];
  return fs.readdirSync(RUNS).sort().map((n) => JSON.parse(fs.readFileSync(path.join(RUNS, n), "utf8")) as RunRecord);
}

function report(runs: RunRecord[]): string {
  const lines = ["| kind | model | runs | hard failures | which | Shabbat items | far items | avg items | avg s per call | avg $ per run |", "|---|---|---|---|---|---|---|---|---|---|"];
  for (const kind of ["itinerary", "suggestions"] as const) {
    for (const model of [CURRENT, CHEAP, NEWER]) {
      const rs = runs.filter((r) => r.kind === kind && r.model === model);
      if (!rs.length) continue;
      const sum = (f: (r: RunRecord) => number) => rs.reduce((a, r) => a + f(r), 0);
      const which = new Map<string, number>();
      for (const r of rs) for (const c of Object.keys(r.hard)) which.set(c, (which.get(c) ?? 0) + 1);
      const calls = sum((r) => r.calls.length);
      lines.push(
        `| ${kind} | ${model} | ${rs.length} | ${sum((r) => hardCount(r.hard))} | ${[...which].map(([c, n]) => `${c} x${n}`).join(", ") || "none"} | ${sum((r) => r.soft.shabbat?.length ?? 0)} | ${sum((r) => r.soft.far?.length ?? 0)} | ${(sum((r) => r.soft.itemCount) / rs.length).toFixed(1)} | ${(sum((r) => r.calls.reduce((a, c) => a + c.ms, 0)) / calls / 1000).toFixed(0)} | ${(sum((r) => r.calls.reduce((a, c) => a + c.costUsd, 0)) / rs.length).toFixed(4)} |`,
      );
    }
  }
  return lines.join("\n");
}

function dryRun(): void {
  let worst = 0;
  for (const j of jobs()) {
    const f = j.fixture;
    const windows = j.kind === "itinerary" ? itineraryCalls(f.trip.start_date, f.trip.end_date, f.flights, f.existing.map((r) => r.day_date!), TIME_ZONE) : [null];
    for (const w of windows) {
      const prompt = buildPrompt(bodyOf(f, j.kind), f.existing, { stays: f.stays, flights: j.kind === "itinerary" ? f.flights : [] }, w);
      worst += worstCaseUsd(j.model, prompt, MAX_TOKENS);
      if (j.run === 1 && j.model === CURRENT) console.log(`${j.kind} ${f.id} ${JSON.stringify(w)}: ${prompt.length} characters`);
    }
  }
  console.log(`${jobs().length} runs. If every call hit its ceiling: $${worst.toFixed(2)}; the guard stops at $${LIMIT_USD}. Nothing was sent.`);
}

async function main() {
  // Free unless --paid is spelled out: npm swallows flags given without the extra "--".
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => a !== "--paid" && a !== "--report");
  if (unknown.length) throw new Error(`Unknown argument: ${unknown.join(" ")}`);
  if (args.includes("--report")) return console.log(report(readRuns()));
  if (!args.includes("--paid")) return dryRun();
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set (see .env.example).");
  fs.mkdirSync(RUNS, { recursive: true });
  // Fails when the file exists. After a crash, check nothing is running and delete run.lock only.
  fs.closeSync(fs.openSync(LOCK, "wx"));
  try {
    await paidRun();
  } finally {
    fs.rmSync(LOCK, { force: true });
  }
}

async function paidRun() {
  const budget = new Budget(LIMIT_USD, spentSoFar());
  const client = new Anthropic({ maxRetries: 0, timeout: PAID_CALL_TIMEOUT_MS });
  const queue = jobs().filter((j) => !fs.existsSync(path.join(RUNS, `${jobId(j)}.json`)));
  let stopped: unknown = null;
  const worker = async () => {
    while (queue.length && !stopped) {
      const job = queue.shift()!;
      try {
        const rec = await runJob(client, budget, job);
        fs.writeFileSync(path.join(RUNS, `${jobId(job)}.json`), `${JSON.stringify(rec, null, 1)}\n`);
        console.log(`${jobId(job)}: hard=${JSON.stringify(Object.keys(rec.hard))} total $${budget.spent.toFixed(3)}`);
      } catch (e) {
        stopped = e;
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  const text = report(readRuns());
  fs.writeFileSync(path.join(RESULTS, "report.md"), `${text}\n\nSpent: $${budget.spent.toFixed(3)} of $${LIMIT_USD}.\n`);
  console.log(`\n${text}\n\nSpent: $${budget.spent.toFixed(3)}`);
  if (stopped) {
    console.error(`Stopped early: ${stopped instanceof Error ? stopped.message : String(stopped)}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
