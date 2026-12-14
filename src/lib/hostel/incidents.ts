import type { Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import type { StudentRecord } from "@/types";
import type { HostelAllotment, HostelBlock, HostelIncidentReport, HostelRoom } from "@/types/hostel";
import { HostelRefused, allotmentId, canWorkOnBlock, cleanIncidentInput } from "./rules";
import { hostelCol, listBlocks, type HostelActor } from "./server";

const NOT_FOUND = (what: string) => new HostelRefused("NOT_FOUND", `${what} not found.`, 404);
const DCW_ONLY = () => new HostelRefused("NO_ACCESS", "Only the Deputy Chief Warden can write or update hostel incident reports.", 403);
const withId = <T>(snap: { id: string; data: () => unknown }) => ({ ...(snap.data() as T), id: snap.id });

export interface IncidentFilter {
  date?: string | null;
  blockId?: string | null;
  status?: string | null;
}

function filterAndSort(docs: HostelIncidentReport[], f: IncidentFilter): HostelIncidentReport[] {
  const d = f.date?.trim();
  const b = f.blockId?.trim();
  const st = f.status?.trim();
  return docs
    .filter((r) => (!d || r.date === d) && (!b || r.blockId === b) && (!st || r.status === st))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAtMs - a.createdAtMs);
}

export async function listHostelIncidents(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  filter: IncidentFilter = {},
): Promise<HostelIncidentReport[]> {
  const [blocks, snap] = await Promise.all([
    actor.role === "WARDEN" ? listBlocks(db, locationId) : Promise.resolve(null),
    hostelCol(db, locationId, "hostelIncidents").get(),
  ]);
  const allowedBlocks = blocks ? new Set(blocks.filter((b) => canWorkOnBlock(actor, b)).map((b) => b.id)) : null;

  const docs = snap.docs
    .map((d) => withId<HostelIncidentReport>(d))
    .filter((r) => !allowedBlocks || allowedBlocks.has(r.blockId));

  return filterAndSort(docs, filter);
}

export async function listCollegeHostelIncidents(
  db: Firestore,
  locationId: string,
  collegeId: string,
  filter: IncidentFilter = {},
): Promise<HostelIncidentReport[]> {
  const snap = await hostelCol(db, locationId, "hostelIncidents").where("collegeId", "==", collegeId).get();
  return filterAndSort(snap.docs.map((d) => withId<HostelIncidentReport>(d)), filter);
}

export async function createHostelIncident(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelIncidentReport> {
  if (actor.role !== "DEPUTY_CHIEF_WARDEN") throw DCW_ONLY();
  const clean = cleanIncidentInput(raw, istDateKey(new Date(now)));
  if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);
  const v = clean.value;

  const collegeSnap = await db.collection("colleges").doc(v.collegeId).get();
  if (!collegeSnap.exists || (collegeSnap.data() as { locationId?: string }).locationId !== locationId) {
    throw new HostelRefused("BAD_COLLEGE", "Selected college does not belong to this location.", 400);
  }
  const collegeName = (collegeSnap.data() as { name?: string }).name ?? v.collegeId;

  const [studentSnap, allotSnap] = await Promise.all([
    db.collection("colleges").doc(v.collegeId).collection("students").doc(v.studentId).get(),
    hostelCol(db, locationId, "hostelAllotments").doc(allotmentId(v.collegeId, v.studentId)).get(),
  ]);
  if (!studentSnap.exists) throw NOT_FOUND("Student");
  const student = studentSnap.data() as Partial<StudentRecord>;
  const allot = allotSnap.exists ? withId<HostelAllotment>(allotSnap) : null;
  const activeAllot = allot?.status === "ACTIVE" ? allot : null;

  let blockName = "";
  let roomNo = "";
  let floor: number | null = null;
  if (activeAllot) {
    const [bSnap, rSnap] = await Promise.all([
      hostelCol(db, locationId, "hostelBlocks").doc(activeAllot.blockId).get(),
      hostelCol(db, locationId, "hostelRooms").doc(activeAllot.roomId).get(),
    ]);
    if (bSnap.exists) blockName = (bSnap.data() as HostelBlock).name;
    if (rSnap.exists) {
      const r = rSnap.data() as HostelRoom;
      roomNo = r.roomNo;
      floor = r.floor;
    }
  }

  const ref = hostelCol(db, locationId, "hostelIncidents").doc();
  const report: Omit<HostelIncidentReport, "id"> = {
    date: v.date,
    ...(v.time ? { time: v.time } : {}),
    collegeId: v.collegeId,
    collegeName,
    studentId: v.studentId,
    studentName: student.name ?? activeAllot?.name ?? "",
    regdNo: student.rollNumber ?? activeAllot?.regdNo ?? "",
    department: student.secondaryDepartment || student.department || "",
    course: student.course ?? "",
    year: typeof student.year === "number" ? student.year : null,
    blockId: activeAllot?.blockId ?? "",
    blockName,
    roomId: activeAllot?.roomId ?? "",
    roomNo,
    floor,
    bedNo: activeAllot?.bedNo ?? null,
    ...(v.category ? { category: v.category } : {}),
    whatHappened: v.whatHappened,
    actionTaken: v.actionTaken,
    status: v.status,
    recordedByUid: actor.uid,
    recordedByName: actor.name,
    createdAtMs: now,
    updatedAtMs: now,
  };
  await ref.set(report);
  return { ...report, id: ref.id };
}

export async function updateHostelIncident(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  id: string,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelIncidentReport> {
  if (actor.role !== "DEPUTY_CHIEF_WARDEN") throw DCW_ONLY();
  const ref = hostelCol(db, locationId, "hostelIncidents").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw NOT_FOUND("Incident report");
  const cur = withId<HostelIncidentReport>(snap);

  const merged = {
    date: raw.date ?? cur.date,
    time: raw.time ?? cur.time ?? "",
    collegeId: cur.collegeId,
    studentId: cur.studentId,
    category: raw.category ?? cur.category ?? "",
    whatHappened: raw.whatHappened ?? cur.whatHappened,
    actionTaken: raw.actionTaken ?? cur.actionTaken,
    status: raw.status ?? cur.status,
  };
  const clean = cleanIncidentInput(merged, cur.date);
  if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);

  const patch: Record<string, unknown> = {
    date: clean.value.date,
    time: clean.value.time,
    category: clean.value.category,
    whatHappened: clean.value.whatHappened,
    actionTaken: clean.value.actionTaken,
    status: clean.value.status,
    updatedAtMs: now,
  };
  await ref.update(patch);
  return { ...cur, ...patch } as HostelIncidentReport;
}
