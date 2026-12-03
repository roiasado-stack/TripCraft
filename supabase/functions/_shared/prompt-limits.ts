/**
 * Bounds on the request-supplied text that reaches a model prompt (#78 phase 3).
 *
 * The cost hold is sized before the paid call, so whatever the caller sends must
 * not be able to grow the prompt past what the hold assumed. `generate` builds its
 * suggestions / itinerary / checklist prompt from body.trip and body.participants,
 * and `ask` replays body.message and body.history: each is clamped (or refused)
 * here, on the server, before any hold is taken.
 *
 * Pure (no Deno imports): unit-tested from src/lib/prompt-limits.test.ts.
 */

/** destination, trip_type, budget_level: a real value is a few dozen characters. */
export const TRIP_FIELD_MAX_CHARS = 200;
/** A trip's travellers in one prompt (a big family or a small group). */
export const MAX_PARTICIPANTS = 30;
export const PARTICIPANT_NAME_MAX_CHARS = 120;
export const MAX_PREFERENCES = 10;
export const PREFERENCE_MAX_CHARS = 50;
/** "0-2", "18+", "65 ומעלה". */
export const AGE_RANGE_MAX_CHARS = 20;
/** The free-text place in kind photo / geocode (photo already cut it to this). */
export const PLACE_QUERY_MAX_CHARS = 300;

/**
 * `generate` kinds that carry files (base64 documents/photos) and so get the full
 * GENERATE_MAX_BODY_BYTES. Every other kind sends a trip, its participants and a
 * few short fields - a few KB - and anything over GENERATE_NON_SCAN_MAX_BODY_BYTES
 * is refused with 413 before a hold is taken.
 */
export const GENERATE_SCAN_KINDS = ["passports", "voucher", "agenda"] as const;
export const GENERATE_NON_SCAN_MAX_BODY_BYTES = 64 * 1024;

/** The body cap for one `generate` kind, given the scans' own cap. */
export function generateBodyCap(kind: unknown, scanMaxBytes: number): number {
  return (GENERATE_SCAN_KINDS as readonly unknown[]).includes(kind) ? scanMaxBytes : GENERATE_NON_SCAN_MAX_BODY_BYTES;
}

const text = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const isoDay = (v: unknown): string | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

export type PromptTrip = {
  destination: string;
  trip_type: string;
  budget_level: string | null;
  start_date: string | null;
  end_date: string | null;
};

/** body.trip as the prompt may use it: short strings, ISO days or null. */
export function clampTrip(raw: unknown): PromptTrip {
  const t = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    destination: text(t.destination, TRIP_FIELD_MAX_CHARS),
    trip_type: text(t.trip_type, TRIP_FIELD_MAX_CHARS),
    budget_level: text(t.budget_level, TRIP_FIELD_MAX_CHARS) || null,
    start_date: isoDay(t.start_date),
    end_date: isoDay(t.end_date),
  };
}

export type PromptParticipant = {
  name: string;
  age: number | null;
  age_range: string | null;
  preferences: string[];
};

/** body.participants as the prompt may use it: at most MAX_PARTICIPANTS, each field bounded. */
export function clampParticipants(raw: unknown): PromptParticipant[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, MAX_PARTICIPANTS)
    .filter((p): p is Record<string, unknown> => !!p && typeof p === "object")
    .map((p) => ({
      name: text(p.name, PARTICIPANT_NAME_MAX_CHARS),
      age: typeof p.age === "number" && Number.isFinite(p.age) && p.age >= 0 && p.age <= 130 ? p.age : null,
      age_range: text(p.age_range, AGE_RANGE_MAX_CHARS) || null,
      preferences: Array.isArray(p.preferences)
        ? p.preferences
          .filter((x): x is string => typeof x === "string" && x.trim() !== "")
          .slice(0, MAX_PREFERENCES)
          .map((x) => x.trim().slice(0, PREFERENCE_MAX_CHARS))
        : [],
    }));
}

/** One question to the agent. Mirrored as ASK_MAX_MESSAGE_CHARS in src/lib/ai.ts (the input's maxLength). */
export const ASK_MAX_MESSAGE_CHARS = 4000;
/** Each replayed turn of the conversation is cut to this before it reaches the model. */
export const ASK_MAX_TURN_CHARS = 4000;

export type AskMessageVerdict =
  | { ok: true; message: string }
  | { ok: false; error: "empty_message" | "message_too_long" };

/** The question as sent: empty → 400 empty_message, over ASK_MAX_MESSAGE_CHARS → 400 message_too_long. */
export function askMessageVerdict(raw: unknown): AskMessageVerdict {
  const message = typeof raw === "string" ? raw.trim() : "";
  if (!message) return { ok: false, error: "empty_message" };
  if (message.length > ASK_MAX_MESSAGE_CHARS) return { ok: false, error: "message_too_long" };
  return { ok: true, message };
}

export type HistoryTurn = { role: "user" | "assistant"; content: string };

/** The last `maxTurns` non-empty user/assistant turns, each cut to ASK_MAX_TURN_CHARS. */
export function clampHistory(raw: unknown, maxTurns: number): HistoryTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((t): t is { role: "user" | "assistant"; content: string } =>
      !!t && typeof t === "object" &&
      ((t as HistoryTurn).role === "user" || (t as HistoryTurn).role === "assistant") &&
      typeof (t as HistoryTurn).content === "string" && (t as HistoryTurn).content.trim() !== ""
    )
    .slice(-maxTurns)
    .map((t) => ({ role: t.role, content: t.content.slice(0, ASK_MAX_TURN_CHARS) }));
}
