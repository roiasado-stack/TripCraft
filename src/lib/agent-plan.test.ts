import { describe, expect, it } from "vitest";
import type { AgentPlan } from "./types";
import { isAgentBlockedError, planNotice, roleOnScreen } from "./agent-plan";
import { can } from "./permissions";

const pilot: AgentPlan = { terms: "pilot", pilot_ends_on: "2027-01-27", links_until: "2027-03-28", blocked: false };

describe("planNotice", () => {
  it("tells an agent the end date and the link rule from the first day", () => {
    const n = planNotice(pilot)!;
    expect(n.blocked).toBe(false);
    expect(n.title).toContain("27 בינואר 2027");
    expect(n.lines.join(" ")).toContain("28 במרץ 2027");
  });
  it("says the account is read-only once blocked", () => {
    expect(planNotice({ ...pilot, blocked: true })!.lines[0]).toContain("לקריאה בלבד");
  });
  it("says nothing to paid and custom agents, before approval, or without an account", () => {
    expect(planNotice({ ...pilot, terms: "paid" })).toBeNull();
    expect(planNotice({ ...pilot, terms: "custom", pilot_ends_on: null })).toBeNull();
    expect(planNotice({ ...pilot, pilot_ends_on: null })).toBeNull();
    expect(planNotice(null)).toBeNull();
  });
});

it("a locked trip shows no edit control to anyone", () => {
  for (const role of ["owner", "editor", "participant", "viewer"] as const) {
    const shown = roleOnScreen(role, true);
    expect(can(shown, "manage") || can(shown, "edit") || can(shown, "participate")).toBe(false);
    expect(roleOnScreen(role, false)).toBe(role);
  }
});

it("recognises the database's refusal", () => {
  expect(isAgentBlockedError({ message: "agent_pilot_ended", code: "42501" })).toBe(true);
  expect(isAgentBlockedError({ message: "agent_trip_limit_reached" })).toBe(false);
  expect(isAgentBlockedError(null)).toBe(false);
});
