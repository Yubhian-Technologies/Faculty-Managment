import { createHash } from "crypto";
import type { Firestore } from "firebase-admin/firestore";
import type { HostelAcademicYearEntry, HostelBlock } from "@/types/hostel";
import { HostelRefused, cleanAcademicYearInput } from "./rules";
import { hostelCol, type HostelActor } from "./server";

const NOT_FOUND = (what: string) => new HostelRefused("NOT_FOUND", `${what} not found.`, 404);
const ADMIN_ONLY = () => new HostelRefused("NO_ACCESS", "Only Administration can set hostel academic year dates.", 403);
const withId = <T>(snap: { id: string; data: () => unknown }) => ({ ...(snap.data() as T), id: snap.id });

export function academicYearDocId(
  academicYear: string,
  collegeId: string,
  studyYear: number,
  blockIds: string[] = [],
): string {
  const base = `${academicYear.replace(/[^A-Za-z0-9-]/g, "_")}__${collegeId}__${studyYear}`;
  const sorted = Array.from(new Set(blockIds.map((b) => b.trim()).filter(Boolean))).sort();
  if (sorted.length === 0) return base;
  const suffix = createHash("sha256").update(sorted.join(",")).digest("hex").slice(0, 12);
  return `${base}__b_${suffix}`;
}

export async function listHostelAcademicYears(
  db: Firestore,
  locationId: string,
  allowedBlockIds?: string[],
): Promise<HostelAcademicYearEntry[]> {
  const allowedSet = allowedBlockIds ? new Set(allowedBlockIds) : null;
  const snap = await hostelCol(db, locationId, "hostelAcademicYears").get();
  return snap.docs
    .map((d) => {
      const entry = withId<HostelAcademicYearEntry>(d);
      return {
        ...entry,
        blockIds: Array.isArray(entry.blockIds) ? entry.blockIds : [],
        blockNames: Array.isArray(entry.blockNames) ? entry.blockNames : [],
      };
    })
    .filter((e) => !allowedSet || !e.blockIds.length || e.blockIds.some((id) => allowedSet.has(id)))
    .sort((a, b) =>
      b.academicYear.localeCompare(a.academicYear)
      || a.collegeName.localeCompare(b.collegeName)
      || a.studyYear - b.studyYear
      || (a.blockNames?.join(",") ?? "").localeCompare(b.blockNames?.join(",") ?? ""),
    );
}

export async function listStudentAcademicYearDates(
  db: Firestore,
  locationId: string,
  collegeId: string,
  studyYear?: number | null,
  blockId?: string | null,
): Promise<HostelAcademicYearEntry[]> {
  const snap = await hostelCol(db, locationId, "hostelAcademicYears").where("collegeId", "==", collegeId).get();
  const yr = typeof studyYear === "number" && studyYear > 0 ? studyYear : 0;
  const bId = typeof blockId === "string" ? blockId.trim() : "";
  return snap.docs
    .map((d) => {
      const entry = withId<HostelAcademicYearEntry>(d);
      return {
        ...entry,
        blockIds: Array.isArray(entry.blockIds) ? entry.blockIds : [],
        blockNames: Array.isArray(entry.blockNames) ? entry.blockNames : [],
      };
    })
    .filter((e) => {
      const yearMatch = e.studyYear === 0 || (yr > 0 && e.studyYear === yr);
      const blockMatch = e.blockIds.length === 0 || (bId !== "" && e.blockIds.includes(bId));
      return yearMatch && blockMatch;
    })
    .sort((a, b) =>
      b.academicYear.localeCompare(a.academicYear)
      || b.blockIds.length - a.blockIds.length
      || b.studyYear - a.studyYear,
    );
}

export async function upsertHostelAcademicYear(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelAcademicYearEntry> {
  if (actor.role !== "ADMINISTRATION" && actor.role !== "SUPER_ADMIN") throw ADMIN_ONLY();
  const clean = cleanAcademicYearInput(raw);
  if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);
  const v = clean.value;

  const collegeSnap = await db.collection("colleges").doc(v.collegeId).get();
  if (!collegeSnap.exists || (collegeSnap.data() as { locationId?: string }).locationId !== locationId) {
    throw new HostelRefused("BAD_COLLEGE", "Selected college does not belong to this location.", 400);
  }
  const collegeName = (collegeSnap.data() as { name?: string }).name ?? v.collegeId;

  let blockIds: string[] = [];
  let blockNames: string[] = [];
  if (v.blockIds.length > 0) {
    const blocksSnap = await hostelCol(db, locationId, "hostelBlocks").get();
    const blockMap = new Map<string, string>();
    for (const d of blocksSnap.docs) {
      blockMap.set(d.id, (d.data() as HostelBlock).name ?? d.id);
    }
    if (v.blockIds.some((id) => !blockMap.has(id))) {
      throw new HostelRefused("BAD_BLOCK", "One or more selected hostel blocks were not found.", 400);
    }
    // Selecting every active block in the location is normalized to All Hostels ([]).
    if (v.blockIds.length < blockMap.size) {
      blockIds = v.blockIds;
      blockNames = v.blockIds.map((id) => blockMap.get(id) ?? id);
    }
  }

  const id = academicYearDocId(v.academicYear, v.collegeId, v.studyYear, blockIds);
  const prevId = typeof raw.id === "string" ? raw.id.trim() : "";
  const entry: Omit<HostelAcademicYearEntry, "id"> = {
    academicYear: v.academicYear,
    collegeId: v.collegeId,
    collegeName,
    studyYear: v.studyYear,
    blockIds,
    blockNames,
    openDate: v.openDate,
    closingDate: v.closingDate,
    ...(v.note ? { note: v.note } : {}),
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedAtMs: now,
  };
  await hostelCol(db, locationId, "hostelAcademicYears").doc(id).set(entry);
  if (prevId && prevId !== id) {
    await hostelCol(db, locationId, "hostelAcademicYears").doc(prevId).delete();
  }
  return { ...entry, id };
}

export async function deleteHostelAcademicYear(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  id: string,
): Promise<void> {
  if (actor.role !== "ADMINISTRATION" && actor.role !== "SUPER_ADMIN") throw ADMIN_ONLY();
  const ref = hostelCol(db, locationId, "hostelAcademicYears").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw NOT_FOUND("Academic year entry");
  await ref.delete();
}
