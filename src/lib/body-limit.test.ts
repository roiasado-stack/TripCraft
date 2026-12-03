import { describe, expect, it } from "vitest";
import {
  ASK_MAX_BODY_BYTES,
  DEMO_REQUEST_MAX_BODY_BYTES,
  GENERATE_MAX_BODY_BYTES,
  declaredTooLarge,
  readJsonCapped,
} from "../../supabase/functions/_shared/body-limit";
import { ASK_MAX_HISTORY, mapInvokeError, recentHistory, type AskTurn } from "./ai";
import { MAX_DOC_BYTES } from "./documents";

/** A request-like object whose body arrives in the given chunks, with an optional Content-Length. */
function fakeRequest(chunks: Uint8Array[], contentLength?: string) {
  let pulled = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled < chunks.length) controller.enqueue(chunks[pulled++]);
      else controller.close();
    },
    cancel() {
      cancelled = true;
    },
    // Pull only when read, so "pulled" counts what readJsonCapped actually read.
  }, { highWaterMark: 0 });
  const headers = new Headers(contentLength === undefined ? {} : { "content-length": contentLength });
  return { req: { headers, body }, pulled: () => pulled, cancelled: () => cancelled };
}

const bytes = (s: string) => new TextEncoder().encode(s);

describe("declaredTooLarge", () => {
  it("refuses a Content-Length over the cap and accepts one at it", () => {
    expect(declaredTooLarge("101", 100)).toBe(true);
    expect(declaredTooLarge("100", 100)).toBe(false);
  });

  it("leaves a missing or unparsable header to the streamed count", () => {
    for (const h of [null, "", "abc", "-5", "1e9"]) expect(declaredTooLarge(h, 100)).toBe(false);
  });
});

describe("readJsonCapped", () => {
  it("parses a body within the cap", async () => {
    const { req } = fakeRequest([bytes('{"kind":'), bytes('"voucher"}')]);
    expect(await readJsonCapped(req, 1000)).toEqual({ ok: true, value: { kind: "voucher" } });
  });

  it("parses Hebrew split across chunks mid-character", async () => {
    const all = bytes('{"name":"רועי"}');
    const { req } = fakeRequest([all.slice(0, 10), all.slice(10)]);
    expect(await readJsonCapped(req, 1000)).toEqual({ ok: true, value: { name: "רועי" } });
  });

  it("refuses an oversized Content-Length without reading the body", async () => {
    const f = fakeRequest([bytes("{}")], "5000");
    expect(await readJsonCapped(f.req, 1000)).toEqual({ ok: false, error: "request_too_large" });
    expect(f.pulled()).toBe(0);
  });

  it("refuses a body over the cap when Content-Length is missing, and stops reading", async () => {
    const chunk = new Uint8Array(400);
    const f = fakeRequest([chunk, chunk, chunk, chunk, chunk]);
    expect(await readJsonCapped(f.req, 1000)).toEqual({ ok: false, error: "request_too_large" });
    expect(f.pulled()).toBeLessThan(5);
    expect(f.cancelled()).toBe(true);
  });

  it("refuses a body over the cap when Content-Length lies", async () => {
    const chunk = new Uint8Array(600);
    const f = fakeRequest([chunk, chunk], "10");
    expect(await readJsonCapped(f.req, 1000)).toEqual({ ok: false, error: "request_too_large" });
  });

  it("reports a body that is not JSON, or no body at all", async () => {
    expect(await readJsonCapped(fakeRequest([bytes("not json")]).req, 1000)).toEqual({ ok: false, error: "bad_json" });
    expect(await readJsonCapped({ headers: new Headers(), body: null }, 1000)).toEqual({ ok: false, error: "bad_json" });
  });
});

describe("body caps fit what the client sends", () => {
  it("lets generate take 17 MiB of scan files, base64-encoded, with room for the JSON", () => {
    expect(Math.ceil((17 * 1024 * 1024) / 3) * 4 + 64 * 1024).toBeLessThan(GENERATE_MAX_BODY_BYTES);
  });

  it("stays under Anthropic's 32 MB request limit, so no body it takes is bound to fail upstream for size", () => {
    expect(GENERATE_MAX_BODY_BYTES).toBeLessThanOrEqual(32_000_000);
  });

  // Honest about the trade-off (#78 phase 2): one document at the app's own upload limit no
  // longer fits a scan; the client shows "file too long, split it" for the 413.
  it("refuses a scan of one document at the app's 20 MiB upload limit", () => {
    expect(Math.ceil(MAX_DOC_BYTES / 3) * 4).toBeGreaterThan(GENERATE_MAX_BODY_BYTES);
  });

  it("lets ask take a full replayed history of long answers", () => {
    const turn = JSON.stringify({ role: "assistant", content: "א".repeat(4000) });
    expect((ASK_MAX_HISTORY + 1) * new TextEncoder().encode(turn).byteLength).toBeLessThan(ASK_MAX_BODY_BYTES);
  });

  it("keeps demo-request tiny", () => {
    expect(DEMO_REQUEST_MAX_BODY_BYTES).toBeLessThanOrEqual(64 * 1024);
  });
});

describe("recentHistory", () => {
  it("sends only the turns the ask function replays", () => {
    const history: AskTurn[] = Array.from({ length: 40 }, (_, i) => ({
      role: i % 2 ? "assistant" : "user",
      content: `turn ${i}`,
    }));
    const sent = recentHistory(history);
    expect(sent).toHaveLength(ASK_MAX_HISTORY);
    expect(sent[sent.length - 1].content).toBe("turn 39");
  });

  it("drops empty turns before counting, like the function", () => {
    const history: AskTurn[] = [
      { role: "user", content: "a" },
      { role: "assistant", content: "  " },
      { role: "user", content: "b" },
    ];
    expect(recentHistory(history).map((t) => t.content)).toEqual(["a", "b"]);
  });
});

describe("mapInvokeError on 413", () => {
  it("reads our own request_too_large body", async () => {
    const context = new Response(JSON.stringify({ error: "request_too_large" }), { status: 413 });
    expect(await mapInvokeError({ name: "FunctionsHttpError", message: "non-2xx", context })).toBe("request_too_large");
  });

  it("maps a platform 413 without our body to request_too_large", async () => {
    const context = new Response("Payload Too Large", { status: 413 });
    expect(await mapInvokeError({ name: "FunctionsHttpError", message: "non-2xx", context })).toBe("request_too_large");
  });
});
