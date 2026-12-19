import type { Firestore } from "firebase-admin/firestore";
import { batchNotify } from "@/lib/notify";
import type { HostelAllotment, HostelBlock, HostelIssueReport, HostelRoom } from "@/types/hostel";
import { HostelRefused, allotmentId, canWorkOnBlock, cleanIssueDecisionInput, cleanIssueInput } from "./rules";
import { notifyLocationUsers } from "./notifyHostel";
import { hostelCol, listBlocks, type HostelActor } from "./server";

const NOT_FOUND = (what: string) => new HostelRefused("NOT_FOUND", `${what} not found.`, 404);
const ISSUE_HANDLER_ONLY = () =>
  new HostelRefused("NO_ACCESS", "Only Wardens or the Deputy Chief Warden can manage student hostel issues.", 403);
const NO_BLOCK_ACCESS = () => new HostelRefused("NO_ACCESS", "You can only update issues for blocks assigned to you.", 403);
const withId = <T>(snap: { id: string; data: () => unknown }) => ({ ...(snap.data() as T), id: snap.id });

export async function listHostelIssues(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
): Promise<HostelIssueReport[]> {
  if (actor.role !== "WARDEN" && actor.role !== "DEPUTY_CHIEF_WARDEN") throw ISSUE_HANDLER_ONLY();
  const [blocks, snap] = await Promise.all([
    actor.role === "WARDEN" ? listBlocks(db, locationId) : Promise.resolve(null),
    hostelCol(db, locationId, "hostelIssues").get(),
  ]);
  const allowed = blocks ? new Set(blocks.filter((b) => canWorkOnBlock(actor, b)).map((b) => b.id)) : null;

  return snap.docs
    .map((d) => withId<HostelIssueReport>(d))
    .filter((i) => !allowed || allowed.has(i.blockId))
    .sort((a, b) => Number(a.status === "COMPLETED") - Number(b.status === "COMPLETED") || b.createdAtMs - a.createdAtMs);
}

export async function listStudentOwnIssues(
  db: Firestore,
  locationId: string,
  collegeId: string,
  studentId: string,
): Promise<HostelIssueReport[]> {
  const snap = await hostelCol(db, locationId, "hostelIssues").where("studentId", "==", studentId).get();
  return snap.docs
    .map((d) => withId<HostelIssueReport>(d))
    .filter((i) => i.collegeId === collegeId)
    .sort((a, b) => b.createdAtMs - a.createdAtMs);
}

export async function listRepBlockIssues(
  db: Firestore,
  locationId: string,
  blockId: string,
): Promise<HostelIssueReport[]> {
  const snap = await hostelCol(db, locationId, "hostelIssues").where("blockId", "==", blockId).get();
  return snap.docs
    .map((d) => withId<HostelIssueReport>(d))
    .filter((i) => i.issueScope === "BLOCK" || i.reportedByRole === "HR")
    .sort((a, b) => Number(a.status === "COMPLETED") - Number(b.status === "COMPLETED") || b.createdAtMs - a.createdAtMs);
}

export async function createStudentHostelIssue(
  db: Firestore,
  locationId: string,
  collegeId: string,
  student: { id: string; uid: string; name: string; rollNumber?: string; hosteller?: unknown },
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelIssueReport> {
  if (student.hosteller !== true) {
    throw new HostelRefused("NOT_HOSTELLER", "Only hostel students can submit hostel issue reports.", 403);
  }
  const clean = cleanIssueInput(raw);
  if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);
  const v = clean.value;

  const repId = allotmentId(collegeId, student.id);
  const [collegeSnap, allotSnap, repSnap] = await Promise.all([
    db.collection("colleges").doc(collegeId).get(),
    hostelCol(db, locationId, "hostelAllotments").doc(repId).get(),
    v.issueScope === "BLOCK" ? hostelCol(db, locationId, "hostelReps").doc(repId).get() : Promise.resolve(null),
  ]);
  const allot = allotSnap.exists ? withId<HostelAllotment>(allotSnap) : null;
  if (!allot || allot.status !== "ACTIVE") {
    throw new HostelRefused("NO_ROOM", "You do not have an active hostel room allotment yet.", 409);
  }
  if (v.issueScope === "BLOCK" && !repSnap?.exists) {
    throw new HostelRefused("NO_ACCESS", "Only a Hostel Representative can report block-wide common area issues.", 403);
  }

  const [blockSnap, roomSnap] = await Promise.all([
    hostelCol(db, locationId, "hostelBlocks").doc(allot.blockId).get(),
    hostelCol(db, locationId, "hostelRooms").doc(allot.roomId).get(),
  ]);
  const block = blockSnap.exists ? withId<HostelBlock>(blockSnap) : null;
  const room = roomSnap.exists ? withId<HostelRoom>(roomSnap) : null;
  const collegeName = collegeSnap.exists ? ((collegeSnap.data() as { name?: string }).name ?? collegeId) : collegeId;

  const ref = hostelCol(db, locationId, "hostelIssues").doc();
  const issue: Omit<HostelIssueReport, "id"> = {
    collegeId,
    collegeName,
    studentId: student.id,
    studentUid: student.uid,
    studentName: student.name,
    regdNo: student.rollNumber ?? allot.regdNo ?? "",
    blockId: allot.blockId,
    blockName: block?.name ?? "",
    roomId: allot.roomId,
    roomNo: room?.roomNo ?? "",
    floor: room ? room.floor : null,
    bedNo: allot.bedNo ?? null,
    issueScope: v.issueScope,
    ...(v.locationDetail ? { locationDetail: v.locationDetail } : {}),
    reportedByRole: v.issueScope === "BLOCK" ? "HR" : "STUDENT",
    category: v.category,
    title: v.title,
    description: v.description,
    status: "PENDING",
    resolutionNote: "",
    resolvedByUid: null,
    resolvedByName: null,
    resolvedByRole: null,
    resolvedAtMs: null,
    createdAtMs: now,
    updatedAtMs: now,
  };
  await ref.set(issue);

  const dcwSnap = await db
    .collection("locations")
    .doc(locationId)
    .collection("locationUsers")
    .where("role", "==", "DEPUTY_CHIEF_WARDEN")
    .get();
  const dcwUids = dcwSnap.docs
    .filter((d) => (d.data() as { isActive?: boolean }).isActive !== false)
    .map((d) => d.id);
  const wardenUids = block?.wardenUids ?? [];

  await Promise.all([
    notifyLocationUsers(
      db,
      locationId,
      wardenUids,
      "HOSTEL_ISSUE_REPORTED",
      `Hostel Issue (${issue.blockName || "Block"}): ${v.title}`,
      `${student.name} (Room ${issue.roomNo || "—"}) reported a ${v.category} issue.`,
      "/warden/issues",
    ),
    notifyLocationUsers(
      db,
      locationId,
      dcwUids,
      "HOSTEL_ISSUE_REPORTED",
      `Hostel Issue (${issue.blockName || "Block"}): ${v.title}`,
      `${student.name} (Room ${issue.roomNo || "—"}) reported a ${v.category} issue.`,
      "/deputy-chief-warden/issues",
    ),
  ]);

  return { ...issue, id: ref.id };
}

export async function updateHostelIssueStatus(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  id: string,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelIssueReport> {
  if (actor.role !== "WARDEN" && actor.role !== "DEPUTY_CHIEF_WARDEN") throw ISSUE_HANDLER_ONLY();
  const clean = cleanIssueDecisionInput(raw);
  if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);
  const v = clean.value;

  const ref = hostelCol(db, locationId, "hostelIssues").doc(id);
  const blocks = actor.role === "WARDEN" ? await listBlocks(db, locationId) : null;
  const allowed = blocks ? new Set(blocks.filter((b) => canWorkOnBlock(actor, b)).map((b) => b.id)) : null;

  const updated = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw NOT_FOUND("Issue report");
    const cur = withId<HostelIssueReport>(snap);
    if (allowed && !allowed.has(cur.blockId)) throw NO_BLOCK_ACCESS();

    const patch: Record<string, unknown> = {
      status: v.status,
      resolutionNote: v.resolutionNote,
      updatedAtMs: now,
      ...(v.status === "COMPLETED"
        ? {
            resolvedByUid: actor.uid,
            resolvedByName: actor.name,
            resolvedByRole: actor.role,
            resolvedAtMs: now,
          }
        : {
            resolvedByUid: null,
            resolvedByName: null,
            resolvedByRole: null,
            resolvedAtMs: null,
          }),
    };
    tx.update(ref, patch);
    return { ...cur, ...patch } as HostelIssueReport;
  });

  if (v.status === "COMPLETED" && updated.studentUid) {
    await batchNotify(
      db,
      updated.collegeId,
      [updated.studentUid],
      "HOSTEL_ISSUE_COMPLETED",
      `Issue Completed: ${updated.title}`,
      v.resolutionNote
        ? `Marked completed by ${actor.name}: ${v.resolutionNote.slice(0, 120)}`
        : `Your hostel issue was marked completed by ${actor.name}.`,
      "/student/hostel-issues",
    ).catch(() => undefined);
  }

  return updated;
}
