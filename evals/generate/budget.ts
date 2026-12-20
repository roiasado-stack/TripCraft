/**
 * The eval's spend guard. Every paid call reserves its worst case first, and the
 * call isn't made if spent + reserved could pass the limit. Pure: unit-tested from
 * src/lib/generate-eval-checks.test.ts.
 */

export type Price = { input: number; output: number };

/** USD per million tokens, https://platform.claude.com/docs/en/about-claude/pricing (2026-12-16). Haiku: prompts up to 100k. */
export const PRICES: Record<string, Price> = {
  "claude-sonnet-5": { input: 2, output: 10 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
};

export function costUsd(model: string, inputTokens: number, outputTokens: number): number {
  const p = PRICES[model];
  if (!p) throw new Error(`No price for ${model}`);
  return (inputTokens * p.input + outputTokens * p.output) / 1_000_000;
}

/** Input tokens can't exceed the prompt's UTF-8 bytes, so bytes + a little framing is a safe upper bound. */
export function worstCaseUsd(model: string, prompt: string, maxTokens: number): number {
  return costUsd(model, new TextEncoder().encode(prompt).length + 200, maxTokens);
}

export class Budget {
  private spentUsd: number;
  private reservedUsd = 0;
  private readonly limitUsd: number;

  constructor(limitUsd: number, alreadySpentUsd = 0) {
    this.limitUsd = limitUsd;
    this.spentUsd = alreadySpentUsd;
  }

  get spent(): number {
    return this.spentUsd;
  }

  /** True when other calls still hold money that may come back. */
  get busy(): boolean {
    return this.reservedUsd > 1e-12;
  }

  tryReserve(worstUsd: number): boolean {
    // Written so that anything unreadable (NaN) refuses the call.
    if (!(worstUsd >= 0) || !(this.spentUsd + this.reservedUsd + worstUsd <= this.limitUsd)) return false;
    this.reservedUsd += worstUsd;
    return true;
  }

  /** `actualUsd` null (or unreadable) = the call may have been billed: count its worst case. Returns what was counted. */
  settle(worstUsd: number, actualUsd: number | null): number {
    this.reservedUsd = Math.max(0, this.reservedUsd - worstUsd);
    const counted = isCost(actualUsd) ? actualUsd : worstUsd;
    this.spentUsd += counted;
    return counted;
  }
}

const isCost = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** What the ledger says was spent: each call's real cost, or its whole hold when it never settled. Throws on a line it can't read. */
export function ledgerTotal(jsonl: string): number {
  const calls = new Map<string, number>();
  for (const line of jsonl.split("\n").filter((l) => l.trim())) {
    const r = JSON.parse(line) as { id?: unknown; hold?: unknown; cost?: unknown };
    if (typeof r.id !== "string") throw new Error("Unreadable ledger line");
    if (isCost(r.cost)) calls.set(r.id, r.cost);
    else if (isCost(r.hold)) calls.set(r.id, r.hold);
    else if (!calls.has(r.id)) throw new Error("Unreadable ledger line");
  }
  return [...calls.values()].reduce((a, b) => a + b, 0);
}
