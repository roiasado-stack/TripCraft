import { describe, expect, it } from "vitest";
import { matchKnowledgeDestination } from "../../supabase/functions/ask/prompt";
import { KNOWLEDGE_CHUNKS } from "../../evals/knowledge-source";

// #143: Athens and Dubai joined the verified knowledge base.
describe("knowledge base destination match", () => {
  it.each([
    ["אתונה, יוון", "athens"],
    ["טיול באתונה", "athens"],
    ["Athens", "athens"],
    ["דובאי", "dubai"],
    ["חופשה בדובאי", "dubai"],
    ["Dubai, UAE", "dubai"],
    ["אבו דאבי", "dubai"],
    ["רומא", "rome"],
  ])("%s → %s", (input, slug) => {
    expect(matchKnowledgeDestination(input)).toBe(slug);
  });

  it("stays null for places the base does not cover", () => {
    expect(matchKnowledgeDestination("סלוניקי, יוון")).toBeNull();
    expect(matchKnowledgeDestination("יוון")).toBeNull();
  });

  it("has items for every destination the matcher can return", () => {
    const covered = new Set(KNOWLEDGE_CHUNKS.map((c) => c.destination));
    for (const slug of ["cyprus", "rome", "batumi", "athens", "dubai"]) expect(covered.has(slug as never)).toBe(true);
  });

  it("never calls a Dubai place kosher-certified without a named source", () => {
    for (const c of KNOWLEDGE_CHUNKS.filter((k) => k.destination === "dubai")) {
      expect(c.content).not.toMatch(/מלון כשר(?!״)/);
      expect(c.content).not.toContain("בהשגחת");
    }
  });
});
