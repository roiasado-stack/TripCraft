import { supabase } from "@/lib/supabase";
import { SAMPLE_TRIP_HREF } from "@/lib/sample-trip";

/*
 * Which link opened the sample trip. A link we send carries `?src=<code>` (for example
 * /sample-trip?src=wave1-agency-name); each open is stored with the code and the server's time
 * (migration 033, record_demo_open). Nothing about the visitor is sent: no IP, device or name.
 */

export const DIRECT_SOURCE = "direct";
const STORE_KEY = "tc_demo_src";
const DONE_KEY = "tc_demo_opened";

/** The same shape the database accepts (033). Anything else, such as an email address, is ignored. */
export function parseSource(search: string): string | null {
  const raw = new URLSearchParams(search).get("src")?.trim().toLowerCase() ?? "";
  return /^[a-z0-9][a-z0-9_-]{1,39}$/.test(raw) && /[a-z]/.test(raw) && raw !== DIRECT_SOURCE ? raw : null;
}

/** The sample trip's address, keeping the source the visitor arrived with. */
export function sampleTripHref(search: string): string {
  const source = parseSource(search);
  return source ? `${SAMPLE_TRIP_HREF}?src=${source}` : SAMPLE_TRIP_HREF;
}

/** Private modes can refuse sessionStorage; then an open may be counted again, never lost. */
function readSession(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeSession(key: string, value: string) {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    /* see readSession */
  }
}

/**
 * The link's code if it has one, else the one this tab arrived with (back from the document page).
 * A browser that asks not to be tracked is counted without a code.
 */
export function currentSource(search: string): string {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  if (nav.doNotTrack === "1" || nav.globalPrivacyControl === true) return DIRECT_SOURCE;
  const source = parseSource(search);
  if (source) writeSession(STORE_KEY, source);
  return source ?? readSession(STORE_KEY) ?? DIRECT_SOURCE;
}

/** Records one open per tab and source. Best effort: the page never waits for it or shows an error. */
export async function recordDemoOpen(search: string): Promise<void> {
  const source = currentSource(search);
  if (readSession(DONE_KEY) === source) return;
  writeSession(DONE_KEY, source);
  const { error } = await supabase.rpc("record_demo_open", { p_source: source });
  if (error) {
    console.error(error);
    writeSession(DONE_KEY, "");
  }
}
