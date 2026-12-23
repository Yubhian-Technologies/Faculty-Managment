import type { Firestore } from "firebase-admin/firestore";
import type { ClassAdjustment } from "@/types";
import { dmy } from "@/lib/utils";
import { AdjustmentError, actOn, buildOptions, createAdjustment, notifyFaculty, todayIST, type Actor, type PeriodOption } from "./server";
import { dateProblem, MAX_REASON } from "./rules";

// HOD bulk Work Adjustment: a faculty member's periods over a day, a week or any range, each handed to a colleague.
// Every period is created through createAdjustment exactly like the HOD's single-period arrangement (same rules,
// locks, audit, in force at once) - this file only plans the run, runs it one by one and sends ONE summary notice
// per person. Nothing here changes how a period is taught; currentPeriod.ts keeps reading the same adjustments.

/** Periods arranged in one call. The page sends longer plans in several calls (same `batchId`). */
export const MAX_BULK_ITEMS = 60;
/** Dates the preview returns in one call. The page asks in chunks for a longer range. */
export const MAX_RANGE_DAYS = 31;

export interface BulkItem { date: string; slotId: string; toFacultyId: string; toAssignmentId: string }
export interface BulkFailure { item: BulkItem; reason: string }
export interface BulkResult { created: { item: BulkItem; id: string }[]; failed: BulkFailure[] }

// ---------------------------------------------------------------------------------------------------------------
// Pure helpers

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Every date from `from` to `to` inclusive ("YYYY-MM-DD"). Empty when the range is invalid. */
export function datesBetween(from: string, to: string): string[] {
  if (!DATE_RE.test(from) || !DATE_RE.test(to) || to < from) return [];
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d <= end && out.length <= 3660) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/** The body's items, checked and de-duplicated (a period is listed once). Throws AdjustmentError. */
export function cleanItems(raw: unknown, today: string): BulkItem[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new AdjustmentError("Select at least one period.");
  if (raw.length > MAX_BULK_ITEMS) throw new AdjustmentError(`Arrange up to ${MAX_BULK_ITEMS} periods at a time.`);
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const seen = new Set<string>();
  const out: BulkItem[] = [];
  for (const r of raw as Record<string, unknown>[]) {
    const item: BulkItem = { date: str(r?.date), slotId: str(r?.slotId), toFacultyId: str(r?.toFacultyId), toAssignmentId: str(r?.toAssignmentId) };
    if (!item.slotId) throw new AdjustmentError("Select a period.");
    if (!item.toFacultyId) throw new AdjustmentError("Select a colleague for every period.");
    if (!item.toAssignmentId) throw new AdjustmentError("Select the subject the colleague will teach in every period.");
    const problem = dateProblem(item.date, today, null);
    if (problem) throw new AdjustmentError(problem);
    const key = `${item.date}|${item.slotId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  // Earlier dates first, so a colleague taking two periods is checked in time order.
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Runs `create` for each item one after another (a colleague who takes one period is busy for the next). A refused item is reported; the rest still run. */
export async function runBulk(items: BulkItem[], create: (item: BulkItem) => Promise<{ id: string }>): Promise<BulkResult> {
  const result: BulkResult = { created: [], failed: [] };
  for (const item of items) {
    try {
      const { id } = await create(item);
      result.created.push({ item, id });
    } catch (err) {
      if (err instanceof AdjustmentError) result.failed.push({ item, reason: err.message });
      else {
        console.error("[class-adjustments/bulk]", err);
        result.failed.push({ item, reason: "Unable to arrange this period. Try again." });
      }
    }
  }
  return result;
}

/** "3 classes (06/10/2026 - 08/10/2026)" - the dates are the earliest and latest of the list. */
export function spanLabel(dates: string[]): string {
  const sorted = [...dates].sort();
  if (!sorted.length) return "";
  const first = dmy(sorted[0]);
  const last = dmy(sorted[sorted.length - 1]);
  return `${sorted.length} class${sorted.length === 1 ? "" : "es"} (${first === last ? first : `${first} - ${last}`})`;
}

/** "Asha (3), Bala (1)" */
export function countsLabel(names: string[]): string {
  const counts = new Map<string, number>();
  for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
  return [...counts.entries()].map(([n, k]) => `${n} (${k})`).join(", ");
}

// ---------------------------------------------------------------------------------------------------------------
// Preview: a faculty member's periods for every date of a range

export interface RangeDay { date: string; periods: PeriodOption[]; noClassReason: string | null }

/** `from` may not be before today; the range is at most MAX_RANGE_DAYS dates. An HOD has no limit on how far ahead. */
export async function buildRangeOptions(db: Firestore, c: string, facultyId: string, from: string, to: string):
  Promise<{ faculty: { id: string; name: string }; days: RangeDay[] }> {
  const today = todayIST();
  const problem = dateProblem(from, today, null) ?? dateProblem(to, today, null);
  if (problem) throw new AdjustmentError(problem);
  const dates = datesBetween(from, to);
  if (!dates.length) throw new AdjustmentError("The last date can't be before the first date.");
  if (dates.length > MAX_RANGE_DAYS) throw new AdjustmentError(`Choose up to ${MAX_RANGE_DAYS} days at a time.`);

  const days: RangeDay[] = [];
  let faculty = { id: facultyId, name: "" };
  // A few dates at a time: each one reads the faculty member's day and every candidate's day.
  for (let i = 0; i < dates.length; i += 3) {
    const part = await Promise.all(dates.slice(i, i + 3).map(async (date) => {
      const r = await buildOptions(db, c, facultyId, date, { noLimit: true, shared: true });
      return { date, requester: r.requester, periods: r.periods, noClassReason: r.noClassReason ?? null };
    }));
    for (const p of part) {
      faculty = { id: p.requester.id, name: p.requester.name };
      days.push({ date: p.date, periods: p.periods, noClassReason: p.noClassReason });
    }
  }
  return { faculty, days };
}

// ---------------------------------------------------------------------------------------------------------------
// Apply

const col = (db: Firestore, c: string) => db.collection("colleges").doc(c);

export interface BulkActor { uid: string; name: string; hodDepartments: string[]; inchargeSectionIds?: string[] }

/**
 * The faculty member must be someone else: in one of the HOD's departments, or teaching (now) in a section the caller is
 * class in-charge of. Their own classes use the usual request, so the colleague can accept.
 */
export async function assertCanArrangeFor(db: Firestore, c: string, caller: { facultyId: string; hodDepartments: string[]; inchargeSectionIds: string[] }, facultyId: string): Promise<void> {
  if (!caller.hodDepartments.length && !caller.inchargeSectionIds.length) throw new AdjustmentError("Only an HOD or a class in-charge can arrange classes for someone else.", 403);
  if (!facultyId) throw new AdjustmentError("Select a faculty member.");
  if (facultyId === caller.facultyId) throw new AdjustmentError("Your own classes are adjusted with the usual request, so the colleague can accept.", 400);
  const f = await col(db, c).collection("facultyMembers").doc(facultyId).get();
  if (!f.exists) throw new AdjustmentError("Faculty record not found. It may have been deleted.", 404);
  if (caller.hodDepartments.includes((f.data() as { department?: string }).department ?? "")) return;
  if (caller.inchargeSectionIds.length) {
    const sections = new Set(caller.inchargeSectionIds);
    const teaches = await col(db, c).collection("teachingAssignments").where("facultyId", "==", facultyId).get();
    if (teaches.docs.some((d) => { const a = d.data() as { isPast?: boolean; sectionId?: string }; return !a.isPast && !!a.sectionId && sections.has(a.sectionId); })) return;
  }
  throw new AdjustmentError("This faculty member is not in your department or teaching your class.", 403);
}

/** Drops the periods the caller may not arrange (outside their departments and their class sections). */
export function arrangeable<T extends { department: string; sectionId: string }>(caller: { hodDepartments: string[]; inchargeSectionIds: string[] }, periods: T[]): T[] {
  return periods.filter((p) => caller.hodDepartments.includes(p.department) || caller.inchargeSectionIds.includes(p.sectionId));
}

/** Arranges every item for `facultyId` (an HOD of the faculty member's department - checked by the route). */
export async function applyBulk(db: Firestore, c: string, who: BulkActor, facultyId: string, items: BulkItem[], reasonIn: unknown, batchIdIn?: string):
  Promise<BulkResult & { batchId: string }> {
  const reason = (typeof reasonIn === "string" ? reasonIn : "").trim().slice(0, MAX_REASON);
  const batchId = batchIdIn || col(db, c).collection("classAdjustments").doc().id;
  const actor: Actor = { uid: who.uid, name: who.name, asHod: true, hodDepartments: who.hodDepartments, inchargeSectionIds: who.inchargeSectionIds, quiet: true };

  const result = await runBulk(items, (item) => createAdjustment(db, c, actor, {
    kind: "ADJUST", date: item.date, requesterFacultyId: facultyId, slotId: item.slotId,
    toFacultyId: item.toFacultyId, toAssignmentId: item.toAssignmentId, reason, batchId,
  }));

  if (result.created.length) await notifySummary(db, c, who.name, who.hodDepartments.length ? "HOD" : "class in-charge", facultyId, result.created.map((x) => x.id), "ARRANGED");
  return { ...result, batchId };
}

/** Cancels every open adjustment of a batch the HOD may cancel; those with attendance already taken (or outside their department) are reported. */
export async function cancelBatch(db: Firestore, c: string, who: BulkActor & { facultyId: string }, batchId: string, reason?: string):
  Promise<{ cancelled: string[]; skipped: { id: string; label: string; reason: string }[] }> {
  const snap = await col(db, c).collection("classAdjustments").where("batchId", "==", batchId).get();
  if (snap.empty) throw new AdjustmentError("Class adjustments not found. They may have been deleted.", 404);
  const cancelled: string[] = [];
  const skipped: { id: string; label: string; reason: string }[] = [];
  const docs = snap.docs.sort((a, b) => String(a.get("date")).localeCompare(String(b.get("date"))));
  for (const d of docs) {
    const a = d.data() as ClassAdjustment;
    if (a.status !== "PENDING" && a.status !== "ACCEPTED") continue;
    try {
      await actOn(db, c, d.id, "CANCEL", who, reason, true);
      cancelled.push(d.id);
    } catch (err) {
      if (!(err instanceof AdjustmentError)) throw err;
      skipped.push({ id: d.id, label: `${dmy(a.date)} ${a.legs[0]?.sectionName ?? ""}`.trim(), reason: err.message });
    }
  }
  if (cancelled.length) await notifySummary(db, c, who.name, who.hodDepartments.length ? "HOD" : "class in-charge", docs[0].get("requesterFacultyId") as string, cancelled, "CANCELLED");
  return { cancelled, skipped };
}

/** One notice for the faculty member whose classes moved and one for each colleague who took some. */
async function notifySummary(db: Firestore, c: string, hodName: string, roleName: string, requesterId: string, ids: string[], kind: "ARRANGED" | "CANCELLED") {
  const snaps = await db.getAll(...ids.map((id) => col(db, c).collection("classAdjustments").doc(id)));
  const rows = snaps.filter((s) => s.exists).map((s) => s.data() as ClassAdjustment);
  if (!rows.length) return;
  const type = kind === "ARRANGED" ? "CLASS_ADJUSTMENT_ARRANGED" : "CLASS_ADJUSTMENT_CANCELLED";
  const title = kind === "ARRANGED" ? `Classes adjusted by ${roleName}` : "Class adjustments cancelled";
  const verb = kind === "ARRANGED" ? "arranged" : "cancelled";
  const requesterName = rows[0].requesterName;

  await notifyFaculty(db, c, requesterId, type, title,
    `${hodName} ${verb} ${spanLabel(rows.map((r) => r.date))} of yours, taken by ${countsLabel(rows.map((r) => r.counterpartName))}. See Work Adjustments.`);
  const takers = new Map<string, ClassAdjustment[]>();
  for (const r of rows) takers.set(r.counterpartFacultyId, [...(takers.get(r.counterpartFacultyId) ?? []), r]);
  for (const [fid, list] of takers) {
    await notifyFaculty(db, c, fid, type, title,
      `${hodName} ${verb} ${spanLabel(list.map((r) => r.date))} of ${requesterName} for you to take with your own subject. See Work Adjustments.`);
  }
}
