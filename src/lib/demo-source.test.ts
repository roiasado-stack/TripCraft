import { describe, expect, it } from "vitest";
import { parseSource, sampleTripHref } from "@/lib/demo-source";

describe("parseSource", () => {
  it("reads a link code, in lower case", () => {
    expect(parseSource("?src=wave1-agency_a")).toBe("wave1-agency_a");
    expect(parseSource("?utm_source=x&src=Wave1-B")).toBe("wave1-b");
  });
  it("ignores a missing code and anything that isn't one", () => {
    for (const s of ["", "?src=", "?src=a", "?src=dana%40example.com", "?src=050 1234567", "?src=-x1", `?src=${"a".repeat(41)}`, "?src=דנה"])
      expect(parseSource(s)).toBeNull();
  });
  it("doesn't let a link claim to be a visit without a code", () => {
    expect(parseSource("?src=direct")).toBeNull();
    expect(parseSource("?src=050-1234567")).toBeNull();
  });
});

describe("sampleTripHref", () => {
  it("keeps only the source", () => {
    expect(sampleTripHref("?src=wave1-a&audience=agent")).toBe("/sample-trip?src=wave1-a");
    expect(sampleTripHref("?audience=agent")).toBe("/sample-trip");
  });
});
