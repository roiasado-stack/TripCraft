/**
 * Which files the document scans (voucher, passports, agenda) can read (#147).
 * The model takes PDF, JPEG, PNG, GIF and WebP only; anything else (RTF, Word,
 * an iPhone HEIC) failed there and reached the user as "AI unavailable".
 * The answer comes from the file's first bytes, not its name or declared type:
 * Windows labels an .rtf "application/msword", and a HEIC is often renamed .jpg.
 * Pure (no Deno/Node imports): the browser checks before uploading, the function
 * checks again before any hold or paid call. Tested in src/lib/scan-file.test.ts.
 */

/** Base64 characters that cover the first 1,024 bytes, where a PDF header may start. */
const HEAD_CHARS = 1368;

/** The media type to send to the model, or null when it can't read the file. */
export function scanMediaType(base64: unknown): string | null {
  if (typeof base64 !== "string") return null;
  let head: string;
  try {
    head = atob(base64.slice(0, HEAD_CHARS));
  } catch {
    return null;
  }
  if (head.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (head.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (head.startsWith("GIF87a") || head.startsWith("GIF89a")) return "image/gif";
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") return "image/webp";
  // Last: some generators write a few bytes before the PDF header.
  if (head.includes("%PDF-")) return "application/pdf";
  return null;
}
