import { describe, expect, it } from "vitest";
import { AGENT_LIMITS } from "@/lib/agent-offer";
import { MAX_DOC_BYTES } from "@/lib/documents";
import accounts from "../../supabase/migrations/022_agent_accounts.sql?raw";
import importBookings from "../components/ImportBookings.tsx?raw";

// The page promises these numbers, so they must be the ones the product enforces.
describe("published agent limits", () => {
  const columnDefault = (name: string) => Number(new RegExp(`${name}\\s+\\w+(?:\\([\\d,]+\\))? NOT NULL DEFAULT ([\\d.]+)`).exec(accounts)?.[1]);

  it("match the database defaults", () => {
    expect(columnDefault("max_active_trips")).toBe(AGENT_LIMITS.activeTrips);
    expect(columnDefault("ai_monthly_usd")).toBe(AGENT_LIMITS.aiMonthlyUsd);
    expect(columnDefault("ai_daily_usd")).toBe(AGENT_LIMITS.aiDailyUsd);
  });
  it("match the upload limits", () => {
    const max = /const MAX_FILES = (\d+)/.exec(importBookings)?.[1];
    expect(Number(max)).toBe(AGENT_LIMITS.filesPerBuild);
    expect(MAX_DOC_BYTES).toBe(AGENT_LIMITS.fileMb * 1024 * 1024);
  });
});
