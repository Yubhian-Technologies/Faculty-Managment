// Pure rules for official documents (no I/O): cleaning what the editor sends, the status machine, printed labels.

import type {
  DocumentBlock, DocumentKind, DocumentStatus, LetterFields, OfficialDocument, RecipientSpec, DocumentSignatory,
} from "@/types/officialDocument";
import { DOCUMENT_SENDER_ROLES } from "./roles";

export const MAX_BLOCKS = 60;
export const MAX_TABLE_ROWS = 40;
export const MAX_TABLE_COLS = 12;
export const MAX_BULLETS = 40;
export const MAX_TEXT = 8000;
export const MAX_LABELS = 30;
export const KINDS: DocumentKind[] = ["CIRCULAR", "NOTICE", "LETTER", "OTHER"];

export class DocumentInputError extends Error {}

const str = (v: unknown, max = 500): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const strList = (v: unknown, maxItems = 60, max = 200): string[] =>
  Array.isArray(v) ? Array.from(new Set(v.map((x) => str(x, max)).filter(Boolean))).slice(0, maxItems) : [];

export function emptyRecipients(): RecipientSpec {
  return {
    roles: [],
    students: { enabled: false, departments: [], years: [], courses: [], residence: "ALL" },
    staff: { kind: "NONE", teachingRoles: [], supportingCategory: "ALL", departments: [] },
    extraLabels: [],
    layout: "INLINE",
  };
}

export function emptyLetter(): LetterFields {
  return { from: "", to: "", through: "", salutation: "", subject: "", closing: "", regards: "" };
}

/** The Principal, Vice Principal and Dean are chosen once, under Roles: an older choice of them under the staff roles moves there. Returns the same object when nothing moves. */
export function normalizeRecipients(spec: RecipientSpec): RecipientSpec {
  const moved = spec.staff.teachingRoles.filter((r) => COLLEGE_LEVEL_ROLES.includes(r));
  if (!moved.length) return spec;
  const rest = spec.staff.teachingRoles.filter((r) => !COLLEGE_LEVEL_ROLES.includes(r));
  // Emptying the list would mean "every teaching role", so the teaching part is switched off instead.
  const kind = rest.length ? spec.staff.kind : spec.staff.kind === "TEACHING" ? "NONE" : spec.staff.kind === "ALL" ? "SUPPORTING" : spec.staff.kind;
  return { ...spec, roles: Array.from(new Set([...spec.roles, ...moved])), staff: { ...spec.staff, kind, teachingRoles: rest } };
}

export function cleanRecipients(raw: unknown): RecipientSpec {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const s = (r.students && typeof r.students === "object" ? r.students : {}) as Record<string, unknown>;
  const f = (r.staff && typeof r.staff === "object" ? r.staff : {}) as Record<string, unknown>;
  const residence = s.residence === "HOSTELLER" || s.residence === "DAY_SCHOLAR" ? s.residence : "ALL";
  const kind = f.kind === "ALL" || f.kind === "TEACHING" || f.kind === "SUPPORTING" ? f.kind : "NONE";
  const cat = f.supportingCategory === "TECHNICAL" || f.supportingCategory === "NON_TECHNICAL" ? f.supportingCategory : "ALL";
  return normalizeRecipients({
    roles: strList(r.roles, 60, 60),
    students: {
      enabled: s.enabled === true,
      departments: strList(s.departments),
      years: Array.isArray(s.years) ? Array.from(new Set(s.years.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 10))).sort((a, b) => a - b) : [],
      courses: strList(s.courses),
      residence,
    },
    staff: { kind, teachingRoles: strList(f.teachingRoles, 60, 60), supportingCategory: cat, departments: strList(f.departments) },
    extraLabels: strList(r.extraLabels, MAX_LABELS, 120),
    layout: r.layout === "STACKED" ? "STACKED" : "INLINE",
    ...(Array.isArray(r.joined) ? { joined: strList(r.joined, 60, 300) } : {}),
    ...(Array.isArray(r.order) ? { order: strList(r.order, 60, 300) } : {}),
  });
}

export function hasAnyRecipient(spec: RecipientSpec): boolean {
  return spec.roles.length > 0 || spec.students.enabled || spec.staff.kind !== "NONE" || spec.extraLabels.length > 0;
}

let blockSeq = 0;
const newId = () => `b${Date.now().toString(36)}${(blockSeq++).toString(36)}`;

export function cleanBlocks(raw: unknown): DocumentBlock[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw new DocumentInputError("Document content is not valid.");
  if (raw.length > MAX_BLOCKS) throw new DocumentInputError(`A document can have at most ${MAX_BLOCKS} sections.`);
  const out: DocumentBlock[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") throw new DocumentInputError("A section is not valid.");
    const b = item as Record<string, unknown>;
    let id = str(b.id, 40) || newId();
    if (seen.has(id)) id = newId();
    seen.add(id);
    switch (b.type) {
      case "heading": {
        const level = b.level === 1 || b.level === 3 ? b.level : 2;
        out.push({ id, type: "heading", text: str(b.text, 300), level, ...(b.align === "center" ? { align: "center" as const } : {}) });
        break;
      }
      case "paragraph":
        out.push({ id, type: "paragraph", text: str(b.text, MAX_TEXT), ...(b.align === "center" || b.align === "left" ? { align: b.align } : {}) });
        break;
      case "bullets": {
        const items = Array.isArray(b.items) ? b.items.map((x) => str(x, 1000)) : [];
        if (items.length > MAX_BULLETS) throw new DocumentInputError(`A list can have at most ${MAX_BULLETS} items.`);
        out.push({ id, type: "bullets", items, ordered: b.ordered === true });
        break;
      }
      case "table": {
        const rows = Array.isArray(b.rows) ? b.rows : [];
        if (rows.length > MAX_TABLE_ROWS) throw new DocumentInputError(`A table can have at most ${MAX_TABLE_ROWS} rows.`);
        const width = Math.max(1, ...rows.map((r) => (Array.isArray(r) ? r.length : 0)));
        if (width > MAX_TABLE_COLS) throw new DocumentInputError(`A table can have at most ${MAX_TABLE_COLS} columns.`);
        // Every row gets the same number of cells, so a printed table is never ragged.
        const grid = rows.map((r) => Array.from({ length: width }, (_, i) => str(Array.isArray(r) ? r[i] : "", 500)));
        out.push({ id, type: "table", rows: grid, headerRow: b.headerRow !== false });
        break;
      }
      case "image": {
        const url = str(b.url, 2000);
        // Only images this app stored (Firebase Storage) are ever printed.
        if (url && !url.startsWith("https://firebasestorage.googleapis.com/")) throw new DocumentInputError("Images must be uploaded to the system.");
        const w = Number(b.widthPercent);
        out.push({ id, type: "image", url, caption: str(b.caption, 300), widthPercent: Number.isFinite(w) ? Math.min(100, Math.max(10, Math.round(w))) : 60 });
        break;
      }
      default:
        throw new DocumentInputError("A section has an unknown type.");
    }
  }
  return out;
}

export function cleanLetter(raw: unknown): LetterFields {
  const l = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    from: str(l.from, 600), to: str(l.to, 600), through: str(l.through, 300), salutation: str(l.salutation, 200),
    subject: str(l.subject, 400), closing: str(l.closing, 300), regards: str(l.regards, 200),
  };
}

export function cleanSignatory(raw: unknown): DocumentSignatory {
  const s = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return { name: str(s.name, 150), designation: str(s.designation, 200) };
}

export interface CleanedDocument {
  kind: DocumentKind;
  /** Other only. */
  kindLabel?: string;
  title: string;
  date: string;
  /** Typed by the College Office; printed as it is. */
  refNo: string;
  /** The College Leadership role sending it. */
  senderRole: string;
  /** The leadership post (Vice Chancellor, Registrar ...) when the sender is one of those seats; "" otherwise. */
  senderPost: string;
  /** Reference / Source: required to send for approval. */
  source: string;
  blocks: DocumentBlock[];
  letter?: LetterFields;
  signatory: DocumentSignatory;
  to: RecipientSpec;
  copyTo: RecipientSpec;
}

/** What the editor sends, cleaned. Throws DocumentInputError with a message fit to show. */
export function cleanDocumentInput(raw: unknown): CleanedDocument {
  const b = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const kind = KINDS.includes(b.kind as DocumentKind) ? (b.kind as DocumentKind) : null;
  if (!kind) throw new DocumentInputError("Select the document type.");
  const date = str(b.date, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new DocumentInputError("Enter a valid date.");
  const letter = kind === "LETTER" ? cleanLetter(b.letter) : undefined;
  const title = str(b.title, 300) || (kind === "LETTER" ? letter?.subject ?? "" : "");
  if (!title) throw new DocumentInputError(kind === "LETTER" ? "Enter the subject." : "Enter the title.");
  const kindLabel = kind === "OTHER" ? str(b.kindLabel, 40) : "";
  return {
    kind, ...(kind === "OTHER" ? { kindLabel } : {}), title, date, refNo: str(b.refNo, 80), source: str(b.source, 300), senderRole: DOCUMENT_SENDER_ROLES.includes(str(b.senderRole, 40)) ? str(b.senderRole, 40) : "", senderPost: DOCUMENT_SENDER_ROLES.includes(str(b.senderRole, 40)) ? str(b.senderPost, 40) : "", blocks: cleanBlocks(b.blocks), letter,
    signatory: cleanSignatory(b.signatory), to: cleanRecipients(b.to), copyTo: cleanRecipients(b.copyTo),
  };
}

/** Problems that stop a document being sent for approval (a draft may be saved incomplete). */
export function submitProblems(d: Pick<CleanedDocument, "kind" | "kindLabel" | "blocks" | "letter" | "signatory" | "to" | "refNo" | "source" | "senderRole">): string[] {
  const p: string[] = [];
  if (!d.refNo) p.push("Enter the Ref. No.");
  if (!d.senderRole) p.push("Choose who is sending the document.");
  if (!d.source) p.push("Enter the Reference / Source.");
  if (d.kind === "OTHER" && !d.kindLabel) p.push("Enter the document type name.");
  const filled = d.blocks.some((b) => (b.type === "table" ? b.rows.some((r) => r.some(Boolean)) : b.type === "bullets" ? b.items.some(Boolean) : b.type === "image" ? Boolean(b.url) : Boolean(b.text)));
  if (!filled) p.push("Add content to the document.");
  if (!d.signatory.name || !d.signatory.designation) p.push("Enter the sender's name and designation.");
  if (!hasAnyRecipient(d.to)) p.push("Choose who the document is addressed to.");
  if (d.kind === "LETTER") {
    if (!d.letter?.to) p.push("Enter the To address.");
    if (!d.letter?.salutation) p.push("Enter the salutation.");
  }
  return p;
}

/** What changed between the saved document and an edit, in words the office reads ("Title", "Content" ...). */
export function changedFields(before: Partial<OfficialDocument>, after: CleanedDocument): string[] {
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const out: string[] = [];
  if (!same(before.title, after.title)) out.push(after.kind === "LETTER" ? "Subject" : "Title");
  if (after.kind === "OTHER" && !same(before.kindLabel ?? "", after.kindLabel ?? "")) out.push("Type Name");
  if (!same(before.source ?? "", after.source)) out.push("Reference / Source");
  if (!same(before.refNo ?? "", after.refNo)) out.push("Ref. No.");
  if (!same(before.date, after.date)) out.push("Date");
  if (!same(before.blocks, after.blocks)) out.push("Content");
  if (after.kind === "LETTER" && !same(before.letter, after.letter)) out.push("Letter Details");
  if (!same(before.to, after.to)) out.push("To");
  if (!same(before.copyTo, after.copyTo)) out.push("Copy To");
  return out;
}

// ─── Status machine ─────────────────────────────────────────────────────────
export type DocumentAction = "EDIT" | "DELETE" | "SUBMIT" | "WITHDRAW_FROM_APPROVAL" | "APPROVE" | "RETURN" | "PUBLISH" | "WITHDRAW";

const ALLOWED: Record<DocumentAction, DocumentStatus[]> = {
  EDIT: ["DRAFT", "RETURNED"],
  DELETE: ["DRAFT", "RETURNED"],
  SUBMIT: ["DRAFT", "RETURNED"],
  WITHDRAW_FROM_APPROVAL: ["PENDING_APPROVAL", "APPROVED"], // an approved document can be taken back for changes before it is published
  APPROVE: ["PENDING_APPROVAL"],
  RETURN: ["PENDING_APPROVAL"],
  PUBLISH: ["APPROVED"],
  WITHDRAW: ["PUBLISHED"],
};

export function canDo(status: DocumentStatus, action: DocumentAction): boolean {
  return ALLOWED[action].includes(status);
}

export function nextStatus(action: DocumentAction): DocumentStatus | null {
  switch (action) {
    case "SUBMIT": return "PENDING_APPROVAL";
    case "WITHDRAW_FROM_APPROVAL": return "DRAFT";
    case "APPROVE": return "APPROVED";
    case "RETURN": return "RETURNED";
    case "PUBLISH": return "PUBLISHED";
    case "WITHDRAW": return "WITHDRAWN";
    default: return null;
  }
}

/** For each printed entry: does it continue the line above (joined with " / ")? The first entry never does. */
export function joinedFlags(labels: string[], spec: { layout?: string; joined?: string[] }): boolean[] {
  return labels.map((l, i) => i > 0 && (spec.joined ? spec.joined.includes(l) : spec.layout !== "STACKED"));
}

/** The printed entries grouped into lines: entries that are joined share a line. */
export function recipientLines(labels: string[], spec: { layout?: string; joined?: string[] }): string[][] {
  const flags = joinedFlags(labels, spec);
  const lines: string[][] = [];
  labels.forEach((l, i) => { if (flags[i]) lines[lines.length - 1].push(l); else lines.push([l]); });
  return lines;
}

/** Teaching roles that belong to the whole college, not to a department: a department choice never filters them out. */
export const COLLEGE_LEVEL_ROLES = ["PRINCIPAL", "VICE_PRINCIPAL", "DEAN"];

/** Roles that work inside a department: chosen next to the Departments in Faculty and Staff, where the department choice narrows them. Every other role is chosen once, under Roles. */
export const DEPARTMENT_ROLES = ["HOD", "PANEL_MEMBER", "DEPARTMENT_OFFICE", "SPECIAL_FACULTY", "RND_COORDINATOR"];

// ─── Printed recipient lines ────────────────────────────────────────────────
const YEAR_ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];

/** The lines printed under To / Copy to: role names, student groups, staff groups, then the typed officials. */
export function recipientLabels(spec: RecipientSpec, roleLabel: (role: string) => string, deptCode: (name: string) => string = (n) => n): string[] {
  const out: string[] = [];
  for (const r of spec.roles) out.push(roleLabel(r));
  if (spec.students.enabled) {
    const s = spec.students;
    const who = s.residence === "HOSTELLER" ? "Hostel Students" : s.residence === "DAY_SCHOLAR" ? "Day Scholars" : "Students";
    const yrs = s.years.length ? `${s.years.map((y) => YEAR_ROMAN[y] ?? String(y)).join(", ")} Year ` : "";
    // Branches print as their short codes; the stored spec keeps the full names, which alone decide who receives it.
    const where = s.departments.length ? ` of ${s.departments.map(deptCode).join(", ")}` : s.courses.length ? ` of ${s.courses.join(", ")}` : "";
    out.push(`All ${yrs}${who}${where}`);
  }
  if (spec.staff.kind !== "NONE") {
    const f = spec.staff;
    const dept = f.departments.length ? ` - ${f.departments.map(deptCode).join(", ")}` : "";
    const supportingLine = `${f.supportingCategory === "TECHNICAL" ? "Technical" : f.supportingCategory === "NON_TECHNICAL" ? "Non-Technical" : "All Non-Teaching"} Staff${dept}`;
    if (f.kind === "ALL" && !f.teachingRoles.length) out.push(`All Teaching and Non-Teaching Staff${dept}`);
    else {
      if (f.kind !== "SUPPORTING") {
        if (!f.teachingRoles.length) out.push(`All Teaching Staff${dept}`);
        else {
          // The Principal, Vice Principal and Dean have no department, so they print without one.
          const bound = f.teachingRoles.filter((r) => !COLLEGE_LEVEL_ROLES.includes(r));
          if (bound.length) out.push(`${bound.map(roleLabel).join(", ")}${dept}`);
          for (const r of f.teachingRoles) if (COLLEGE_LEVEL_ROLES.includes(r)) out.push(roleLabel(r));
        }
      }
      if (f.kind !== "TEACHING") out.push(supportingLine);
    }
  }
  for (const l of spec.extraLabels) out.push(l);
  const unique = Array.from(new Set(out));
  const rank = (l: string) => { const i = spec.order?.indexOf(l) ?? -1; return i < 0 ? Number.MAX_SAFE_INTEGER : i; };
  // Stable: listed entries first in the Office's order, the rest keep their natural order.
  return spec.order?.length ? unique.map((l, i) => ({ l, i })).sort((a, b) => rank(a.l) - rank(b.l) || a.i - b.i).map((x) => x.l) : unique;
}
