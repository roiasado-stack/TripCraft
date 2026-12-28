/*
 * The agent offer as published on /agents, on the sample trip and in the access request.
 * Price, pilot and what happens after it: Roi's decisions of 2026-12-28.
 */

export const AGENT_PRICE = "99 ₪ לחודש לסוכן";
export const AGENT_PRICE_VAT = "לא כולל מע״מ";
export const PILOT_DAYS = 30;
/** How long a client's link stays readable after an unpaid pilot (or until the trip ends, if sooner). */
export const PILOT_LINK_GRACE_DAYS = 60;

export const AGENT_CTA_LABEL = "בקשו פיילוט ללא תשלום";
export const AGENT_DEMO_HREF = "/agents#demo";

/** The two halves of the end-of-pilot rule (enforced by migration 034). Shown before an agent signs up. */
export const PILOT_END_TERMS = [
  "לא ממשיכים למנוי בתשלום? החשבון ננעל ליצירה, לעריכה ולשליחת קישורים חדשים.",
  `קישור שכבר נשלח ללקוח נשאר פתוח לקריאה בלבד עד סוף הטיול או עד ${PILOT_LINK_GRACE_DAYS} יום מסוף הפיילוט, המוקדם מביניהם.`,
] as const;

/**
 * Limits the product really enforces, with where each number lives. Change one there and here together:
 * agent-offer.test.ts reads them from the source and fails when they drift.
 */
export const AGENT_LIMITS = {
  activeTrips: 30, // agent_accounts.max_active_trips default (022)
  filesPerBuild: 20, // MAX_FILES in ImportBookings.tsx
  fileMb: 20, // MAX_DOC_BYTES in documents.ts
  aiMonthlyUsd: 15, // agent_accounts.ai_monthly_usd default (022)
  aiDailyUsd: 3, // agent_accounts.ai_daily_usd default (022)
} as const;
