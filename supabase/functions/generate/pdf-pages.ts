/**
 * Page limit for the itinerary import (kind "agenda"): a long PDF costs many
 * times a normal programme, and the daily AI cap is shared between agents.
 * The PDF library is passed in (Deno imports it as npm:pdf-lib, the unit test
 * from node_modules), so this file stays pure.
 */

export const AGENDA_MAX_PDF_PAGES = 20;

type PdfLoader = {
  load(data: string, options: { ignoreEncryption: boolean; updateMetadata: boolean }): Promise<{ getPageCount(): number }>;
};

export type PdfPageError = "pdf_too_long" | "pdf_unreadable";

/** `null` when the PDFs among `files` fit the limit together. Fails closed: a
 *  PDF whose pages can't be counted is refused. Images are not counted. */
export async function agendaPdfError(
  files: { media_type: string; data: string }[],
  loader: PdfLoader,
): Promise<PdfPageError | null> {
  let pages = 0;
  for (const file of files) {
    if (file.media_type !== "application/pdf") continue;
    try {
      const doc = await loader.load(file.data, { ignoreEncryption: true, updateMetadata: false });
      const count = doc.getPageCount();
      if (!(count > 0)) return "pdf_unreadable";
      pages += count;
    } catch {
      return "pdf_unreadable";
    }
    if (pages > AGENDA_MAX_PDF_PAGES) return "pdf_too_long";
  }
  return null;
}
