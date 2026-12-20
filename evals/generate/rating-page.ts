/**
 * The blind comparison Roi rates: ten pairs (five trips, runs 1 and 2) of today's
 * model against the cheap one, sides and order shuffled. Free: reads saved runs only.
 *
 *   node evals/generate/rating-page.ts            # writes results/rating.html and results/blind-key.json
 *   node evals/generate/rating-page.ts 1A 2= 3B…  # scores his answers with the key
 *
 * The page never names a model. The key is written once and never replaced, so
 * answers given on an earlier copy of the page can't be scored with another shuffle.
 */

import { randomInt } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Item } from "./checks.ts";
import { FIXTURES } from "./fixtures.ts";
import { CHEAP, CURRENT, type RunRecord, readRuns } from "./run.ts";

const RESULTS = path.join(path.dirname(fileURLToPath(import.meta.url)), "results");
const KEY = path.join(RESULTS, "blind-key.json");
type Pair = { fixture: string; run: number; a: string; b: string };

function shuffle<T>(list: T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const find = (runs: RunRecord[], p: Pair, model: string) =>
  runs.find((r) => r.kind === "itinerary" && r.fixture === p.fixture && r.run === p.run && r.model === model);

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
function dayTitle(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return `יום ${DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}, ${d}.${m}`;
}

function side(rec: RunRecord, letter: string): string {
  const byDay = new Map<string, Item[]>();
  for (const i of rec.items as Item[]) byDay.set(i.day_date, [...(byDay.get(i.day_date) ?? []), i]);
  const days = [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(
    ([day, items]) =>
      `<h4>${dayTitle(day)}</h4><ul>${items
        .map((i) => `<li><b><bdi>${esc(i.start_time?.slice(0, 5) ?? "")}</bdi> ${esc(i.title)}</b>${i.location ? ` <span>${esc(i.location)}</span>` : ""}${i.description ? `<p>${esc(i.description)}</p>` : ""}</li>`)
        .join("")}</ul>`,
  );
  return `<div class="side"><h3>מסלול ${letter}</h3>${days.join("") || "<p>לא חזר מסלול.</p>"}</div>`;
}

function page(pairs: Pair[], runs: RunRecord[]): string {
  const body = pairs.map((p, n) => {
    const f = FIXTURES.find((x) => x.id === p.fixture)!;
    const option = (v: string, t: string) => `<label><input type="radio" name="p${n + 1}" value="${v}"> ${t}</label>`;
    return `<section><h2>זוג ${n + 1} מתוך ${pairs.length}</h2><p class="trip">${esc(f.label)}</p>
<div class="sides">${side(find(runs, p, p.a)!, "א")}${side(find(runs, p, p.b)!, "ב")}</div>
<fieldset><legend>איזה מסלול היית שולח ללקוח?</legend>${option("A", "א טוב יותר")}${option("=", "אותו דבר")}${option("B", "ב טוב יותר")}</fieldset></section>`;
  });
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>דירוג מסלולים</title><style>
*{box-sizing:border-box}body{margin:0 auto;max-width:70rem;padding:1rem 1rem 8rem;font:1rem/1.5 Heebo,Arial,sans-serif;color:#14233b;background:#f4f9fd}
h1{font-size:1.5rem}h2{font-size:1.25rem;margin:0}h3{margin:0;position:sticky;top:0;background:#fff;padding:.5rem 0}h4{margin:1rem 0 .25rem;color:#0b5c8a}
section{margin:2.5rem 0;border-top:3px solid #0b5c8a;padding-top:1rem}.trip{margin:.25rem 0 1rem}.sides{display:grid;grid-template-columns:1fr 1fr;gap:.75rem}
.side{background:#fff;border:1px solid #cfe0ec;border-radius:.75rem;padding:.5rem .75rem;min-width:0;overflow-wrap:anywhere}ul{margin:0;padding:0;list-style:none}li{margin:.4rem 0}li p{margin:0}li span{color:#4a5b70}
fieldset{margin:1rem 0 0;border:0;padding:0;display:flex;flex-wrap:wrap;gap:.5rem}legend{font-weight:700;margin-bottom:.5rem}label{background:#fff;border:1px solid #7d9bb0;border-radius:.75rem;padding:.75rem 1rem;cursor:pointer}label:has(:checked){background:#0b5c8a;color:#fff}
.bar{position:fixed;inset:auto 0 0;background:#14233b;color:#fff;padding:.75rem 1rem;display:flex;gap:1rem;align-items:center;flex-wrap:wrap}.bar button{font:inherit;font-weight:700;border:0;border-radius:.75rem;padding:.6rem 1.2rem;background:#f5b301;color:#14233b;cursor:pointer}
@media(max-width:40rem){.sides{grid-template-columns:1fr}}</style></head><body>
<h1>איזה מסלול עדיף?</h1><p>עשרה זוגות מסלולים, כל זוג לאותו טיול. לא כתוב מי יצר כל אחד. אפשר לעצור ולהמשיך אחר כך: הבחירות נשמרות במכשיר הזה. בסוף לוחצים על "העתקת התשובות" ושולחים בצ'אט.</p>
${body.join("\n")}
<div class="bar"><span id="n" role="status"></span><button id="c">העתקת התשובות</button><output id="o" dir="ltr"></output></div>
<script>
const K="tc-rating-140",N=${pairs.length};let s={};try{s=JSON.parse(localStorage.getItem(K))||{}}catch{}
const text=()=>Array.from({length:N},(_,i)=>s[i+1]?(i+1)+s[i+1]:"").filter(Boolean).join(" ");
const show=()=>{document.getElementById("n").textContent="דורגו "+Object.keys(s).length+" מתוך "+N};
for(const k in s){const e=document.querySelector('input[name="p'+k+'"][value="'+s[k]+'"]');if(e)e.checked=true}
document.addEventListener("change",e=>{if(e.target.type==="radio"){s[e.target.name.slice(1)]=e.target.value;try{localStorage.setItem(K,JSON.stringify(s))}catch{}show()}});
document.getElementById("c").onclick=async()=>{const t=text();document.getElementById("o").textContent=t;try{await navigator.clipboard.writeText(t);document.getElementById("n").textContent="הועתק"}catch{}};show();
</script></body></html>`;
}

function score(pairs: Pair[], answers: string[]): void {
  const picks = new Map(answers.map((a) => [Number.parseInt(a, 10), a.replace(/^\d+/, "").toUpperCase()]));
  let win = 0;
  let tie = 0;
  let loss = 0;
  pairs.forEach((p, n) => {
    const pick = picks.get(n + 1);
    if (pick !== "A" && pick !== "B" && pick !== "=") throw new Error(`No answer for pair ${n + 1}`);
    const chosen = pick === "=" ? "tie" : pick === "A" ? p.a : p.b;
    if (chosen === "tie") tie++;
    else if (chosen === CHEAP) win++;
    else loss++;
    console.log(`${n + 1}. ${p.fixture} run ${p.run}: ${chosen}`);
  });
  console.log(`${CHEAP}: ${win} wins, ${tie} ties, ${loss} losses. Needs at least 6 wins or ties: ${win + tie >= 6 ? "met" : "NOT met"}.`);
}

const answers = process.argv.slice(2);
const saved = fs.existsSync(KEY) ? (JSON.parse(fs.readFileSync(KEY, "utf8")) as Pair[]) : null;
if (answers.length) {
  if (!saved) throw new Error("No results/blind-key.json to score with.");
  score(saved, answers);
} else {
  const runs = readRuns();
  // The cheap model is on each side five times, so a habit of picking one side can't help it.
  const cheapFirst = shuffle([...Array(5).fill(true), ...Array(5).fill(false)] as boolean[]);
  const pairs: Pair[] =
    saved ??
    shuffle(FIXTURES.flatMap((f) => [1, 2].map((run) => ({ fixture: f.id, run })))).map((p, n) => ({
      ...p,
      a: cheapFirst[n] ? CHEAP : CURRENT,
      b: cheapFirst[n] ? CURRENT : CHEAP,
    }));
  for (const p of pairs) for (const m of [CHEAP, CURRENT]) if (!find(runs, p, m)) throw new Error(`Missing run: ${p.fixture} ${p.run} ${m}`);
  if (!saved) fs.writeFileSync(KEY, `${JSON.stringify(pairs, null, 1)}\n`);
  fs.writeFileSync(path.join(RESULTS, "rating.html"), page(pairs, runs));
  console.log(`Wrote ${path.join(RESULTS, "rating.html")}`);
}
