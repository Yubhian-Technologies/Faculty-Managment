import type { DocumentBlock, DocumentKind, OfficialDocument, RecipientSpec } from "@/types/officialDocument";
import { emptyLetter, emptyRecipients } from "@/lib/officialDocuments/rules";

export interface DocumentOptions {
  roles: { value: string; label: string }[];
  teachingRoles: { value: string; label: string }[];
  departments: string[];
  departmentCodes?: Record<string, string>;
  years: number[];
  courses: string[];
}

export interface RecipientPreview {
  to: { roles: number; teaching: number; supporting: number; students: number } | null;
  copyTo: { roles: number; teaching: number; supporting: number; students: number } | null;
  total: number;
  studentsWithoutLogin: number;
}

/** What the editor holds: a document without the fields the server owns. */
export interface DraftDocument {
  id?: string;
  version?: number;
  kind: DocumentKind;
  title: string;
  date: string;
  refNo: string;
  blocks: DocumentBlock[];
  letter: ReturnType<typeof emptyLetter>;
  signatory: { name: string; designation: string };
  to: RecipientSpec;
  copyTo: RecipientSpec;
}

export const newBlockId = () => `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function newBlock(type: DocumentBlock["type"]): DocumentBlock {
  const id = newBlockId();
  switch (type) {
    case "heading": return { id, type, text: "", level: 2 };
    case "paragraph": return { id, type, text: "" };
    case "bullets": return { id, type, items: [""], ordered: false };
    case "table": return { id, type, rows: [["", ""], ["", ""]], headerRow: true };
    case "image": return { id, type, url: "", caption: "", widthPercent: 60 };
  }
}

export function emptyDraft(kind: DocumentKind, signatory = { name: "", designation: "" }): DraftDocument {
  return {
    kind, title: "", date: new Date().toISOString().slice(0, 10), refNo: "", blocks: [newBlock("paragraph")],
    letter: emptyLetter(), signatory, to: emptyRecipients(), copyTo: emptyRecipients(),
  };
}

export function draftFrom(d: OfficialDocument): DraftDocument {
  return {
    id: d.id, version: d.version, kind: d.kind, title: d.title, date: d.date, refNo: d.refNo ?? "", blocks: d.blocks,
    letter: d.letter ?? emptyLetter(), signatory: d.signatory, to: d.to, copyTo: d.copyTo,
  };
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? "Unable to complete the request. Try again.");
  return json;
}

export const post = <T,>(url: string, body: unknown, method = "POST") =>
  api<T>(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
