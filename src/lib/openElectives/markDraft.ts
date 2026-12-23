// Unsaved elective ticks, kept for this browser tab. A phone may reload the page after the faculty switches to another
// app or window; without this the ticks made so far are lost.
import type { AttendanceMode } from "@/lib/studentAttendance/markMode";

export interface MarkDraft {
  date: string; // YYYY-MM-DD (IST) - a draft is only good for its own day
  openKey: string; // group | batch | period
  mode: AttendanceMode | null;
  marks: Record<string, "PRESENT" | "ABSENT">;
  /** The Record of the Class Work typed so far. */
  notes?: string;
}

const keyFor = (uid: string) => `fms-elective-draft:${uid}`;

export function readDraft(uid: string, date: string): MarkDraft | null {
  try {
    const d = JSON.parse(sessionStorage.getItem(keyFor(uid)) ?? "null") as MarkDraft | null;
    return d && d.date === date ? d : null;
  } catch {
    return null; // blocked storage or a damaged value
  }
}

export function writeDraft(uid: string, draft: MarkDraft | null): void {
  try {
    if (draft) sessionStorage.setItem(keyFor(uid), JSON.stringify(draft));
    else sessionStorage.removeItem(keyFor(uid));
  } catch { /* blocked storage: marking works as before */ }
}

/** The loaded list's marks with the unsaved ticks laid over them, only for students still on the list and markable. */
export function withDraft(
  loaded: Record<string, "PRESENT" | "ABSENT">,
  students: readonly { id: string; onDuty?: boolean }[],
  draft: MarkDraft | null,
  openKey: string,
): Record<string, "PRESENT" | "ABSENT"> {
  if (!draft || draft.openKey !== openKey) return loaded;
  const out = { ...loaded };
  for (const s of students) if (!s.onDuty && draft.marks[s.id]) out[s.id] = draft.marks[s.id];
  return out;
}
