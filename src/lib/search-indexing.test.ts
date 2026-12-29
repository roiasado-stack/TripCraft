import { describe, expect, it } from "vitest";
import ROBOTS from "../../public/robots.txt?raw";
import SITEMAP from "../../public/sitemap.xml?raw";
import VERCEL from "../../vercel.json";
import { PRODUCTION_HOST } from "./share-og";

// What search engines may list: the public pages, never a customer's trip. It is all static
// config, and a wrong pattern either exposes trips or drops the home page from search.
const ORIGIN = `https://${PRODUCTION_HOST}`;
const PUBLIC_PAGES = ["/", "/agents", "/sample-trip", "/terms", "/privacy", "/credits", "/accessibility"];

/** Values of one header on a path. The sources here are plain paths or regex groups, so an anchored RegExp matches as Vercel does. */
function headerValues(path: string, key: string): string[] {
  return VERCEL.headers
    .filter((rule) => new RegExp(`^${rule.source}$`).test(path))
    .flatMap((rule) => rule.headers)
    .filter((h) => h.key === key)
    .map((h) => h.value);
}

describe("search indexing", () => {
  it("keeps every trip link out of search, also when the function is called directly", () => {
    expect(headerValues("/share/0b98dbbc42b1cdba8f", "X-Robots-Tag")).toEqual(["noindex"]);
    expect(headerValues("/share/0b98dbbc42b1cdba8f/", "X-Robots-Tag")).toEqual(["noindex"]);
    expect(headerValues("/api/share-og/0b98dbbc42b1cdba8f", "X-Robots-Tag")).toEqual(["noindex"]);
    expect(headerValues("/share/0b98dbbc42b1cdba8f", "Link")).toEqual([]);
  });

  it("keeps invite links out of search, with the security headers intact", () => {
    for (const path of ["/join/0b98dbbc42b1cdba8f", "/join/0b98dbbc42b1cdba8f/"]) {
      expect(headerValues(path, "X-Robots-Tag"), path).toEqual(["noindex"]);
      expect(headerValues(path, "Link"), path).toEqual([]);
      expect(headerValues(path, "Content-Security-Policy"), path).toHaveLength(1);
    }
  });

  it("leaves the public pages indexable, each with its own canonical address", () => {
    for (const page of PUBLIC_PAGES) {
      expect(headerValues(page, "X-Robots-Tag"), page).toEqual([]);
      expect(headerValues(page, "Link"), page).toEqual([`<${ORIGIN}${page}>; rel="canonical"`]);
    }
  });

  it("still sends the security headers on a trip link", () => {
    expect(headerValues("/share/0b98dbbc42b1cdba8f", "Content-Security-Policy")).toHaveLength(1);
  });

  it("lists exactly the public pages in the sitemap", () => {
    const urls = [...SITEMAP.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(urls).toEqual(PUBLIC_PAGES.map((page) => `${ORIGIN}${page}`));
  });

  it("never blocks crawling in robots.txt, which would hide the noindex header", () => {
    expect(ROBOTS).not.toMatch(/^\s*disallow:\s*\S/im);
    expect(ROBOTS).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);
  });
});
