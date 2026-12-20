import { scanMediaType } from "../../supabase/functions/generate/scan-file-type";

export type ScanFile = { media_type: string; data: string };

/** The code aiErrorMessage translates; the `generate` function answers with the same one (415). */
export const UNSUPPORTED_FILE = "unsupported_file";

/**
 * Reads a File as the base64 payload of a document scan. Rejects with
 * Error(UNSUPPORTED_FILE) when the model can't read that format, so nothing is
 * uploaded and no AI call is made (#147).
 */
export function readScanFile(file: File): Promise<ScanFile> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      const data = result.slice(result.indexOf(",") + 1);
      const media_type = scanMediaType(data);
      if (media_type) resolve({ media_type, data });
      else reject(new Error(UNSUPPORTED_FILE));
    };
    reader.onerror = () => reject(reader.error ?? new Error("read_failed"));
    reader.readAsDataURL(file);
  });
}

/**
 * Whether an import that also takes tables (Excel, CSV) should treat the file as
 * a document. Word, RTF and HEIC are included so they reach readScanFile's clear
 * refusal instead of being parsed as text. The name counts because Windows may
 * give no type, or a wrong one.
 */
export function isDocumentFile(file: { name: string; type: string }): boolean {
  return (
    file.type === "application/pdf" ||
    file.type.startsWith("image/") ||
    /\.(pdf|docx?|rtf|odt|pages|hei[cf])$/i.test(file.name)
  );
}
