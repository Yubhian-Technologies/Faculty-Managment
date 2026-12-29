// What an uploaded document REALLY is, judged from its bytes - never from the name or the MIME type the browser (or an
// attacker) put on it. Used by the eight Research & Innovation document uploads (api/upload/*-doc). The type that is stored
// and served is the one found here, so a file cannot be kept as text/html (or anything else) by claiming to be a PDF.

export type DocumentKind = "pdf" | "png" | "jpg";

export const DOCUMENT_TYPES: Record<DocumentKind, { ext: string; contentType: string }> = {
  pdf: { ext: "pdf", contentType: "application/pdf" },
  png: { ext: "png", contentType: "image/png" },
  jpg: { ext: "jpg", contentType: "image/jpeg" },
};

export type DocumentVerdict =
  | { ok: true; kind: DocumentKind; ext: string; contentType: string }
  | { ok: false; code: "EMPTY" | "UNSUPPORTED" | "MISMATCH" | "DAMAGED"; message: string };

export const UPLOAD_MESSAGES = {
  EMPTY: "The file is empty. Select a file with content.",
  UNSUPPORTED: "Only PDF, PNG or JPEG files can be uploaded.",
  MISMATCH: "The file's type does not match its name. Upload a genuine PDF, PNG or JPEG file.",
  DAMAGED: "The file appears damaged or incomplete. Save it again and upload it.",
} as const;

const fail = (code: keyof typeof UPLOAD_MESSAGES): DocumentVerdict => ({ ok: false, code, message: UPLOAD_MESSAGES[code] });

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_IEND = [0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
const startsWith = (b: Buffer, sig: number[], at = 0) => b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v);

/** The buffer without trailing NUL / whitespace padding (some scanners and printers pad the end of a file). */
function trimTail(b: Buffer): Buffer {
  let end = b.length;
  while (end > 0 && (b[end - 1] === 0x00 || b[end - 1] === 0x0a || b[end - 1] === 0x0d || b[end - 1] === 0x20)) end--;
  return b.subarray(0, end);
}

/** The format the bytes announce (by their first bytes only), or null. */
export function announcedKind(b: Buffer): DocumentKind | null {
  if (startsWith(b, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "pdf"; // %PDF-
  if (startsWith(b, PNG_SIGNATURE)) return "png";
  if (startsWith(b, [0xff, 0xd8, 0xff])) return "jpg";
  return null;
}

/** Is a file of this announced format whole? Cheap structural checks - a truncated or garbage-padded file fails. */
function isWhole(kind: DocumentKind, b: Buffer): boolean {
  if (kind === "pdf") {
    // "%PDF-1.x" / "%PDF-2.0", and the "%%EOF" marker within the last 2 KB (the PDF specification puts it in the last 1 KB).
    if (b.length < 32 || !/^%PDF-[12]\.\d/.test(b.subarray(0, 8).toString("latin1"))) return false;
    return trimTail(b).subarray(-2048).toString("latin1").includes("%%EOF");
  }
  if (kind === "png") {
    // signature, an IHDR chunk of 13 bytes with a real width and height, and the closing IEND chunk.
    if (b.length < 45 || !startsWith(b, [0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8)) return false;
    if (b.readUInt32BE(16) === 0 || b.readUInt32BE(20) === 0) return false;
    let end = b.length;
    while (end > 0 && b[end - 1] === 0x00) end--; // zero padding after the file is tolerated
    return end >= PNG_IEND.length && startsWith(b, PNG_IEND, end - PNG_IEND.length);
  }
  // JPEG: starts FF D8 FF and ends with the End Of Image marker FF D9 (zero padding after it is tolerated).
  if (b.length < 20) return false;
  let end = b.length;
  while (end > 0 && b[end - 1] === 0x00) end--;
  return end >= 2 && b[end - 2] === 0xff && b[end - 1] === 0xd9;
}

const KIND_OF_MIME: Record<string, DocumentKind> = {
  "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/pjpeg": "jpg",
};
const KIND_OF_EXT: Record<string, DocumentKind> = { pdf: "pdf", png: "png", jpg: "jpg", jpeg: "jpg" };

/** The extension of a file name ("" when it has none). */
export function extensionOf(name: string | undefined | null): string {
  const n = (name ?? "").trim();
  const dot = n.lastIndexOf(".");
  return dot > 0 && dot < n.length - 1 ? n.slice(dot + 1).toLowerCase() : "";
}

/**
 * Judges an upload. The BYTES decide the type. What the client claimed (MIME type, file name extension) is only compared with
 * it: a claim that names another format - or a format this upload does not take - is refused, a missing or generic claim
 * (empty type, application/octet-stream, a name with no extension) is not held against a genuine file.
 */
export function validateDocument(bytes: Buffer, declared: { mime?: string | null; name?: string | null } = {}): DocumentVerdict {
  if (bytes.byteLength === 0) return fail("EMPTY");
  const kind = announcedKind(bytes);
  if (!kind) return fail("UNSUPPORTED");

  const mime = (declared.mime ?? "").split(";")[0].trim().toLowerCase();
  if (mime && mime !== "application/octet-stream") {
    const claimed = KIND_OF_MIME[mime];
    if (!claimed || claimed !== kind) return fail("MISMATCH");
  }
  const ext = extensionOf(declared.name);
  if (ext) {
    const claimed = KIND_OF_EXT[ext];
    if (!claimed || claimed !== kind) return fail("MISMATCH");
  }
  if (!isWhole(kind, bytes)) return fail("DAMAGED");
  return { ok: true, kind, ...DOCUMENT_TYPES[kind] };
}
