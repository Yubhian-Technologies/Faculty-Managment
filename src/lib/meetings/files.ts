// Files attached to an action item's submission (PDF, Word, Excel, PowerPoint, CSV / text, images). Pure: the bytes
// decide the type (a renamed file is refused), and the stored path is built only from the college, the action item
// and a random id - the name the person gave is kept for display only. The route stores the bytes
// (api/college/meeting-actions/[id]/files) and submitAction checks every path it is given.

/** Vercel refuses a request body over 4.5 MB, so one file stays under that. */
export const ACTION_FILE_MAX_BYTES = 4 * 1024 * 1024;
export const ACTION_FILES_MAX = 5;

export type ActionFileKind = "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "csv" | "txt" | "png" | "jpg";

export const ACTION_FILE_ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,.png,.jpg,.jpeg";
export const ACTION_FILE_TYPES_LABEL = "PDF, Word, Excel, PowerPoint, CSV, text or image";

export const CONTENT_TYPE: Record<ActionFileKind, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  csv: "text/csv",
  txt: "text/plain",
  png: "image/png",
  jpg: "image/jpeg",
};

const extOf = (name: string) => (name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "");

/** What the file really is, from its first bytes (and, for the Office / text families, its extension); null = refused. */
export function detectActionFileKind(bytes: Uint8Array, fileName: string): ActionFileKind | null {
  const ext = extOf(fileName);
  const head = (n: number) => Array.from(bytes.subarray(0, n));
  const starts = (sig: number[]) => bytes.length >= sig.length && sig.every((b, i) => bytes[i] === b);
  if (starts([0x25, 0x50, 0x44, 0x46])) return "pdf"; // %PDF
  if (starts([0x89, 0x50, 0x4e, 0x47])) return "png";
  if (starts([0xff, 0xd8, 0xff])) return "jpg";
  // Word / Excel / PowerPoint since 2007 are zip files; the extension says which.
  if (starts([0x50, 0x4b, 0x03, 0x04])) return ext === "docx" || ext === "xlsx" || ext === "pptx" ? ext : null;
  // Older Word / Excel / PowerPoint (OLE compound file).
  if (starts([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return ext === "doc" || ext === "xls" || ext === "ppt" ? ext : null;
  // Plain text: no NUL byte in the first 8 KB.
  if ((ext === "csv" || ext === "txt") && bytes.length > 0 && !head(8192).includes(0)) return ext;
  return null;
}

/** A display name with no path, control characters or quotes, at most 120 characters. */
export function cleanFileName(name: string, kind: ActionFileKind): string {
  const base = (name.split(/[\\/]/).pop() ?? "").replace(/[\u0000-\u001f"<>|*?:]/g, "").trim().slice(0, 120);
  return base || `file.${kind}`;
}

/** Where an action item's files live; nothing outside it can be attached to or read through that action item. */
export const actionFileFolder = (collegeId: string, actionId: string) => `meeting-actions/${collegeId}/${actionId}/`;

export const formatBytes = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
