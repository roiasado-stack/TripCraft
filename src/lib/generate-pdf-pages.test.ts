import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { AGENDA_MAX_PDF_PAGES, agendaPdfError } from "../../supabase/functions/generate/pdf-pages";

async function pdf(pages: number, useObjectStreams = true) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage();
  return { media_type: "application/pdf", data: await doc.saveAsBase64({ useObjectStreams }) };
}

describe("agendaPdfError", () => {
  it("accepts a PDF at the limit", async () => {
    expect(await agendaPdfError([await pdf(AGENDA_MAX_PDF_PAGES)], PDFDocument)).toBeNull();
  });

  it("refuses one page over, with and without compressed object streams", async () => {
    for (const streams of [true, false]) {
      expect(await agendaPdfError([await pdf(AGENDA_MAX_PDF_PAGES + 1, streams)], PDFDocument)).toBe("pdf_too_long");
    }
  });

  it("counts several PDFs together", async () => {
    expect(await agendaPdfError([await pdf(11), await pdf(10)], PDFDocument)).toBe("pdf_too_long");
  });

  it("ignores images", async () => {
    expect(await agendaPdfError([{ media_type: "image/jpeg", data: "AAAA" }], PDFDocument)).toBeNull();
  });

  it("refuses a file that isn't a readable PDF", async () => {
    const junk = { media_type: "application/pdf", data: btoa("not a pdf") };
    expect(await agendaPdfError([junk], PDFDocument)).toBe("pdf_unreadable");
  });
});
