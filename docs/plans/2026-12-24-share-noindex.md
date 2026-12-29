# Keep trip links out of Google, tidy the public pages (#150)

Approved by Roi in the management hub on 2026-12-23. Static config only: no database, no Edge Function, no UI.

**Goal**
- `/share/*` answers with `X-Robots-Tag: noindex`, so a trip link posted somewhere public is not listed.
- `/robots.txt` and `/sitemap.xml` are real files. Today both return the home page.
- Each public page states its canonical address, on `tripcraft.co.il`. The same build also answers on `tripcraft-lac.vercel.app`.

**Non-goals**
- Blocking `/share` in robots.txt: Google would then never see the noindex.
- Indexing the Rome demo as an exception. It can be added later.

**Added 2026-12-29 (#166, approved 2026-12-27):** `/join/*` invite links get the same noindex. An invite shows the trip name and dates, and a group link lets people join.

**Acceptance criteria**
1. `/share/<slug>` has the noindex header and keeps its title, `og:*` tags and security headers (the WhatsApp card is unchanged).
2. `/`, `/agents` and the legal pages have no noindex, and one canonical `Link` header each.
3. `/robots.txt` is text and blocks nothing. `/sitemap.xml` is XML and lists the public pages only.
4. `npm run check` is green.

**After release (Roi)**: check the headers on the live site, then submit the sitemap in Search Console.
