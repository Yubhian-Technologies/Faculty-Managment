import type { Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import type { StudentRecord } from "@/types";
import type {
  HostelAllotment,
  HostelBlock,
  HostelIncidentReport,
  HostelIncidentStudent,
  HostelRoom,
} from "@/types/hostel";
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

function reportMatchesBlock(r: HostelIncidentReport, blockId: string): boolean {
  return r.blockId === blockId || (Array.isArray(r.blockIds) && r.blockIds.includes(blockId));
}

function filterAndSort(docs: HostelIncidentReport[], f: IncidentFilter): HostelIncidentReport[] {
  const d = f.date?.trim();
  const b = f.blockId?.trim();
  const st = f.status?.trim();
  return docs
    .filter((r) => (!d || r.date === d) && (!b || reportMatchesBlock(r, b)) && (!st || r.status === st))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAtMs - a.createdAtMs);
}

async function resolveIncidentStudents(
  db: Firestore,
  locationId: string,
  collegeId: string,
  studentIds: string[],
): Promise<HostelIncidentStudent[]> {
  const snaps = await Promise.all(
    studentIds.map((sid) =>
      Promise.all([
        db.collection("colleges").doc(collegeId).collection("students").doc(sid).get(),
        hostelCol(db, locationId, "hostelAllotments").doc(allotmentId(collegeId, sid)).get(),
      ]),
    ),
  );

  const uniqueBlockIds = new Set<string>();
  const uniqueRoomIds = new Set<string>();
  const parsed = snaps.map(([studentSnap, allotSnap]) => {
    if (!studentSnap.exists) throw NOT_FOUND("Student");
    const student = studentSnap.data() as Partial<StudentRecord>;
    const allot = allotSnap.exists ? withId<HostelAllotment>(allotSnap) : null;
    const activeAllot = allot?.status === "ACTIVE" ? allot : null;
    if (activeAllot?.blockId) uniqueBlockIds.add(activeAllot.blockId);
    if (activeAllot?.roomId) uniqueRoomIds.add(activeAllot.roomId);
    return { sid: studentSnap.id, student, activeAllot };
  });

  const [blockSnaps, roomSnaps] = await Promise.all([
    Promise.all([...uniqueBlockIds].map((id) => hostelCol(db, locationId, "hostelBlocks").doc(id).get())),
    Promise.all([...uniqueRoomIds].map((id) => hostelCol(db, locationId, "hostelRooms").doc(id).get())),
  ]);
  const blockMap = new Map(blockSnaps.filter((s) => s.exists).map((s) => [s.id, (s.data() as HostelBlock).name]));
  const roomMap = new Map(roomSnaps.filter((s) => s.exists).map((s) => [s.id, s.data() as HostelRoom]));

  return parsed.map(({ sid, student, activeAllot }) => {
    const blockId = activeAllot?.blockId ?? "";
    const roomId = activeAllot?.roomId ?? "";
    const room = roomId ? roomMap.get(roomId) : undefined;
    return {
      studentId: sid,
      studentName: student.name ?? activeAllot?.name ?? "",
      regdNo: student.rollNumber ?? activeAllot?.regdNo ?? "",
      department: student.secondaryDepartment || student.department || "",
      course: student.course ?? "",
      year: typeof student.year === "number" ? student.year : null,
      blockId,
      blockName: blockId ? (blockMap.get(blockId) ?? "") : "",
      roomId,
      roomNo: room?.roomNo ?? "",
      floor: room ? room.floor : null,
      bedNo: activeAllot?.bedNo ?? null,
    };
  });
}

function primaryFieldsFromStudents(students: HostelIncidentStudent[]) {
  const first = students[0];
  const blockIds = Array.from(new Set(students.map((s) => s.blockId).filter(Boolean)));
  return {
    studentId: first.studentId,
    studentName: first.studentName,
    regdNo: first.regdNo,
    department: first.department,
    course: first.course,
    year: first.year,
    blockId: first.blockId,
    blockName: first.blockName,
    roomId: first.roomId,
    roomNo: first.roomNo,
    floor: first.floor,
    bedNo: first.bedNo,
    students,
    studentIds: students.map((s) => s.studentId),
    blockIds,
  };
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
    .filter((r) => !allowedBlocks || [...allowedBlocks].some((id) => reportMatchesBlock(r, id)));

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

  const students = await resolveIncidentStudents(db, locationId, v.collegeId, v.studentIds);

  const ref = hostelCol(db, locationId, "hostelIncidents").doc();
  const report: Omit<HostelIncidentReport, "id"> = {
    date: v.date,
    ...(v.time ? { time: v.time } : {}),
    collegeId: v.collegeId,
    collegeName,
    ...primaryFieldsFromStudents(students),
    ...(v.otherPersons ? { otherPersons: v.otherPersons } : {}),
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
    studentIds: raw.studentIds ?? (cur.studentIds?.length ? cur.studentIds : [cur.studentId]),
    otherPersons: raw.otherPersons ?? cur.otherPersons ?? "",
    category: raw.category ?? cur.category ?? "",
    whatHappened: raw.whatHappened ?? cur.whatHappened,
    actionTaken: raw.actionTaken ?? cur.actionTaken,
    status: raw.status ?? cur.status,
  };
  const clean = cleanIncidentInput(merged, cur.date);
  if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);

  const studentsUpdated = Array.isArray(raw.studentIds) || typeof raw.studentId === "string";
  const resolvedStudents = studentsUpdated
    ? await resolveIncidentStudents(db, locationId, cur.collegeId, clean.value.studentIds)
    : null;

  const patch: Record<string, unknown> = {
    date: clean.value.date,
    time: clean.value.time,
    otherPersons: clean.value.otherPersons,
    category: clean.value.category,
    whatHappened: clean.value.whatHappened,
    actionTaken: clean.value.actionTaken,
    status: clean.value.status,
    ...(resolvedStudents ? primaryFieldsFromStudents(resolvedStudents) : {}),
    updatedAtMs: now,
  };
  await ref.update(patch);
  return { ...cur, ...patch } as HostelIncidentReport;
}
