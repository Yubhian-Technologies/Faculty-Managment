// Counselling periods (pure rules). A section's timetable can hold a COUNSELLING period: in that period each
// counsellor of the section takes attendance of THEIR students only. The cells are kept per section
// (`counsellingPeriods/{sectionId}`); one fixed timetable slot per counsellor and cell is derived from them and kept
// in line with the students' counsellors (planSync). server.ts reads and writes.

export interface CounsellingStudent { id: string; name: string; rollNumber: string; status?: string; mentorUid?: string | null; mentorName?: string | null }
export interface CounsellingCell { day: string; periodNumber: number }

/** Students who take part: not discontinued and not graduated (detained students are still in the section). */
export const takesPart = (s: Pick<CounsellingStudent, "status">) => s.status !== "DISCONTINUED" && s.status !== "GRADUATED";

export interface SectionCounsellors {
  active: number;
  counsellors: { uid: string; name: string; students: number }[];
  unassigned: CounsellingStudent[];
}

export function groupByCounsellor(students: CounsellingStudent[]): SectionCounsellors {
  const active = students.filter(takesPart);
  const by = new Map<string, { uid: string; name: string; students: number }>();
  const unassigned: CounsellingStudent[] = [];
  for (const s of active) {
    if (!s.mentorUid) { unassigned.push(s); continue; }
    const g = by.get(s.mentorUid) ?? { uid: s.mentorUid, name: s.mentorName?.trim() || "Counsellor", students: 0 };
    g.students++;
    by.set(s.mentorUid, g);
  }
  return { active: active.length, counsellors: [...by.values()].sort((a, b) => a.name.localeCompare(b.name)), unassigned };
}

export type PrecheckCode = "NOT_ENABLED" | "NO_SUBJECT" | "NO_STUDENTS" | "NO_COUNSELLORS" | "CELL_OCCUPIED" | "ALREADY_COUNSELLING";

export const PRECHECK_MESSAGE: Record<PrecheckCode, (sectionName: string) => string> = {
  NOT_ENABLED: () => "Counselling periods are not switched on for this college yet.",
  NO_SUBJECT: () => "Counselling is not assigned to this section's semester. Ask Academics to assign the Counselling subject for this semester, then try again.",
  NO_STUDENTS: (s) => `Section ${s} has no students to counsel.`,
  NO_COUNSELLORS: (s) => `No student of ${s} has a counsellor yet. Assign counsellors under Counselling > Assign, then add the Counselling period.`,
  CELL_OCCUPIED: () => "This period already has a class in it. A Counselling period takes the whole period - pick an empty one.",
  ALREADY_COUNSELLING: () => "This period is already a Counselling period.",
};

export type Precheck =
  | { ok: false; code: PrecheckCode; message: string }
  | { ok: true; counsellors: number; students: number; unassigned: number };

/** Whether a Counselling period may be added. Some students without a counsellor is allowed (the caller confirms it). */
export function precheckAdd(i: {
  enabled: boolean; subjectFound: boolean; sectionName: string; cellOccupied: boolean; alreadyCounselling: boolean; section: SectionCounsellors;
}): Precheck {
  const fail = (code: PrecheckCode): Precheck => ({ ok: false, code, message: PRECHECK_MESSAGE[code](i.sectionName) });
  if (!i.enabled) return fail("NOT_ENABLED");
  if (!i.subjectFound) return fail("NO_SUBJECT");
  if (i.alreadyCounselling) return fail("ALREADY_COUNSELLING");
  if (i.cellOccupied) return fail("CELL_OCCUPIED");
  if (i.section.active === 0) return fail("NO_STUDENTS");
  if (i.section.counsellors.length === 0) return fail("NO_COUNSELLORS");
  return { ok: true, counsellors: i.section.counsellors.length, students: i.section.active, unassigned: i.section.unassigned.length };
}

export interface StoredCounsellingSlot { id: string; counsellorUid: string; day: string; periodNumber: number }

const keyOf = (c: CounsellingCell) => `${c.day}:${c.periodNumber}`;

/**
 * What to change so every counsellor of the section has one slot in every Counselling cell, and nobody else has any:
 * add the missing (counsellor, cell) slots, remove the slots of a counsellor with no students left or of a cell that is
 * gone. Idempotent: a second run with the result applied plans nothing.
 */
export function planSync(existing: StoredCounsellingSlot[], cells: CounsellingCell[], counsellorUids: string[]) {
  const wantedCells = new Set(cells.map(keyOf));
  const wantedUids = new Set(counsellorUids);
  const have = new Set(existing.map((s) => `${s.counsellorUid}|${keyOf(s)}`));
  const add: { counsellorUid: string; day: string; periodNumber: number }[] = [];
  for (const uid of counsellorUids) for (const c of cells) if (!have.has(`${uid}|${keyOf(c)}`)) add.push({ counsellorUid: uid, day: c.day, periodNumber: c.periodNumber });
  const remove = existing.filter((s) => !wantedUids.has(s.counsellorUid) || !wantedCells.has(keyOf(s))).map((s) => s.id);
  // A counsellor who loses every slot no longer has a counselling assignment for the section.
  const stillWanted = new Set(existing.filter((s) => wantedUids.has(s.counsellorUid) && wantedCells.has(keyOf(s))).map((s) => s.counsellorUid));
  const droppedCounsellors = [...new Set(existing.map((s) => s.counsellorUid))].filter((u) => !wantedUids.has(u) && !stillWanted.has(u));
  return { add, remove, droppedCounsellors };
}

/** Feature switch, like the other per-college switches: comma-separated college ids, "ALL", empty / unset = off. */
export function counsellingPeriodsOn(collegeId: string, env: string | undefined = process.env.COUNSELLING_PERIOD_COLLEGES): boolean {
  const list = (env ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return list.includes("ALL") || list.includes(collegeId);
}
