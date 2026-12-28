import type { AgentPlan, AgentTerms, TripRole } from "./types";
import { parseLocalDate } from "./trip-dates";

// The agent's terms as the screens show them (migration 034). The database decides who is blocked.

export const AGENT_TERMS_LABEL: Record<AgentTerms, string> = {
  pilot: "פיילוט",
  paid: "מנוי בתשלום",
  custom: "תנאים אישיים",
};

/** The trips trigger refuses a blocked agent's new trip with this code; `ask` and `generate` return it too. */
export const AGENT_BLOCKED_MESSAGE = "הפיילוט הסתיים, ולכן אי אפשר ליצור טיול חדש. להמשך במנוי, כתבו לנו.";

export function isAgentBlockedError(e: unknown): boolean {
  return typeof e === "object" && e !== null && String((e as { message?: string }).message).includes("agent_pilot_ended");
}

/** The role the screens work with: on a locked trip everyone reads and nobody edits, the owner included. */
export function roleOnScreen(role: TripRole, locked: boolean): TripRole {
  return locked ? "viewer" : role;
}

/** "27 בינואר 2027" */
export function planDateHeb(day: string | null): string {
  const d = parseLocalDate(day);
  return d ? d.toLocaleDateString("he-IL", { day: "numeric", month: "long", year: "numeric" }) : "";
}

/** What the agency workspace says about the plan; null when there is nothing to say. */
export function planNotice(plan: AgentPlan | null): { title: string; lines: string[]; blocked: boolean } | null {
  if (!plan || plan.terms !== "pilot" || !plan.pilot_ends_on) return null;
  const until = `קישור שכבר נשלח ללקוח נשאר פתוח לקריאה בלבד עד סוף הטיול או עד ${planDateHeb(plan.links_until)}, המוקדם מביניהם.`;
  return plan.blocked
    ? {
        blocked: true,
        title: `הפיילוט הסתיים ב-${planDateHeb(plan.pilot_ends_on)}`,
        lines: ["החשבון פתוח לקריאה בלבד: אי אפשר ליצור טיולים, לערוך או לשלוח קישורים חדשים.", until],
      }
    : {
        blocked: false,
        title: `הפיילוט פתוח עד ${planDateHeb(plan.pilot_ends_on)}, כולל`,
        lines: ["אין חיוב אוטומטי. בלי מנוי בתשלום, אחרי התאריך הזה החשבון ננעל ליצירה, לעריכה ולשליחת קישורים חדשים.", until],
      };
}
