import { describe, expect, it } from "vitest";
import { aiErrorMessage, scanErrorMessage } from "./ai";
import { isDocumentFile, UNSUPPORTED_FILE } from "./scan-file";
import { scanMediaType } from "../../supabase/functions/generate/scan-file-type";

const b64 = (bytes: string) => btoa(bytes);
const pad = "\0".repeat(3000);

describe("scanMediaType", () => {
  it.each([
    ["application/pdf", "%PDF-1.7\n"],
    ["image/jpeg", "\xff\xd8\xff\xe0\0\x10JFIF"],
    ["image/png", "\x89PNG\r\n\x1a\n\0\0"],
    ["image/gif", "GIF89a"],
    ["image/webp", "RIFF\x10\0\0\0WEBPVP8 "],
  ])("recognises %s from its bytes", (type, head) => {
    expect(scanMediaType(b64(head))).toBe(type);
    expect(scanMediaType(b64(head + pad))).toBe(type);
  });

  it("accepts a PDF with junk before its header, within the first 1,024 bytes", () => {
    expect(scanMediaType(b64("\r\n".repeat(400) + "%PDF-1.4" + pad))).toBe("application/pdf");
    expect(scanMediaType(b64("x".repeat(5000) + "%PDF-1.4"))).toBeNull();
  });

  it.each([
    ["RTF", "{\\rtf1\\ansi"],
    ["DOCX", "PK\x03\x04\x14\0"],
    ["old Word", "\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"],
    ["HEIC", "\0\0\0\x18ftypheic"],
    ["TIFF", "II*\0"],
    ["a RIFF that is not WebP", "RIFF\x10\0\0\0WAVEfmt "],
    ["an empty file", ""],
  ])("refuses %s", (_name, head) => {
    expect(scanMediaType(b64(head + (head && pad)))).toBeNull();
  });

  it("refuses a body that is not base64 text", () => {
    for (const bad of [undefined, null, 5, {}, "***"]) expect(scanMediaType(bad)).toBeNull();
  });
});

describe("isDocumentFile", () => {
  it("sends documents to the scan and tables to the parser", () => {
    for (const name of ["a.pdf", "a.RTF", "a.doc", "a.docx", "IMG_1.HEIC"]) expect(isDocumentFile({ name, type: "" })).toBe(true);
    expect(isDocumentFile({ name: "photo", type: "image/jpeg" })).toBe(true);
    for (const name of ["a.csv", "a.xlsx", "a.txt", "a.json", "list"]) expect(isDocumentFile({ name, type: "" })).toBe(false);
  });
});

describe("the unsupported_file message", () => {
  it("asks for a PDF and never says the AI is down", () => {
    for (const msg of [aiErrorMessage(UNSUPPORTED_FILE, ""), scanErrorMessage(UNSUPPORTED_FILE, "")]) {
      expect(msg).toContain("PDF");
      expect(msg).not.toContain("לא זמין");
    }
  });
});
