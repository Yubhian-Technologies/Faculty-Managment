import type { Firestore } from "firebase-admin/firestore";
import { batchNotify } from "@/lib/notify";
import type { HostelRep, HostelRepAttendeeSnapshot, HostelRepMeeting } from "@/types/hostel";
import {
  HostelRefused,
  canWorkOnBlock,
  cleanRepMeetingInput,
  cleanRepMeetingMinutesInput,
  hasMeetingStarted,
  isPastMeetingDateTime,
} from "./rules";
import { notifyLocationUsers } from "./notifyHostel";
import { hostelCol, listBlocks, type HostelActor } from "./server";

const NOT_FOUND = (what: string) => new HostelRefused("NOT_FOUND", `${what} not found.`, 404);
const MEETING_MANAGER_ONLY = () =>
  new HostelRefused("NO_ACCESS", "Only Wardens or the Deputy Chief Warden can schedule or record HR meetings.", 403);
const NO_BLOCK_ACCESS = () => new HostelRefused("NO_ACCESS", "You can only manage HR meetings for blocks assigned to you.", 403);
const withId = <T>(snap: { id: string; data: () => unknown }) => ({ ...(snap.data() as T), id: snap.id });

export async function listRepMeetings(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
): Promise<HostelRepMeeting[]> {
  const [blocks, snap] = await Promise.all([
    actor.role === "WARDEN" ? listBlocks(db, locationId) : Promise.resolve(null),
    hostelCol(db, locationId, "hostelRepMeetings").get(),
  ]);
  const allowedBlocks = blocks ? new Set(blocks.filter((b) => canWorkOnBlock(actor, b)).map((b) => b.id)) : null;

  return snap.docs
    .map((d) => withId<HostelRepMeeting>(d))
    .filter((m) => {
      if (allowedBlocks) {
        return m.blockId === "" ? m.invitedReps.some((r) => allowedBlocks.has(r.blockId)) : allowedBlocks.has(m.blockId);
      }
      return true;
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAtMs - a.createdAtMs);
}

export async function listStudentRepMeetings(
  db: Firestore,
  locationId: string,
  blockId: string,
  repId: string,
): Promise<HostelRepMeeting[]> {
  const snap = await hostelCol(db, locationId, "hostelRepMeetings").get();
  return snap.docs
    .map((d) => withId<HostelRepMeeting>(d))
    .filter((m) => m.blockId === "" || m.blockId === blockId || m.invitedReps.some((r) => r.repId === repId))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAtMs - a.createdAtMs);
}

export async function createRepMeeting(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelRepMeeting> {
  if (actor.role !== "WARDEN" && actor.role !== "DEPUTY_CHIEF_WARDEN") throw MEETING_MANAGER_ONLY();
  const clean = cleanRepMeetingInput(raw);
  if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);
  const v = clean.value;
  if (isPastMeetingDateTime(v.date, v.time, now)) {
    throw new HostelRefused("PAST_TIME", "Cannot schedule an HR meeting in a past date or time.", 400);
  }

  const blocks = await listBlocks(db, locationId);
  const blockMap = new Map(blocks.map((b) => [b.id, b]));
  if (actor.role === "WARDEN" && !v.blockId) {
    throw new HostelRefused("BAD_INPUT", "Select one of your assigned hostel blocks.", 400);
  }
  if (v.blockId) {
    const block = blockMap.get(v.blockId);
    if (!block) throw NOT_FOUND("Block");
    if (actor.role === "WARDEN" && !canWorkOnBlock(actor, block)) throw NO_BLOCK_ACCESS();
  }
  const blockName = v.blockId ? (blockMap.get(v.blockId)?.name ?? "") : "All Hostel Blocks";

  const { invitedReps, notifyByCollege } = await buildInvitedReps(db, locationId, v.blockId, blockMap, blockName);

  const ref = hostelCol(db, locationId, "hostelRepMeetings").doc();
  const meeting: Omit<HostelRepMeeting, "id"> = {
    title: v.title,
    date: v.date,
    time: v.time,
    venue: v.venue,
    agenda: v.agenda,
    blockId: v.blockId,
    blockName,
    invitedReps,
    meetingNotes: "",
    sharedWithAdmin: false,
    sharedAtMs: null,
    sharedByUid: null,
    sharedByName: null,
    sharedByRole: null,
    createdByUid: actor.uid,
    createdByName: actor.name,
    createdByRole: actor.role,
    createdAtMs: now,
    updatedAtMs: now,
  };
  await ref.set(meeting);

  await Promise.all(
    [...notifyByCollege.entries()].map(([collegeId, uids]) =>
      batchNotify(
        db,
        collegeId,
        uids,
        "HOSTEL_REP_MEETING",
        `HR Meeting: ${v.title}`,
        `${v.date} at ${v.time} · Venue: ${v.venue}`,
        "/student/hostel-rep",
      ).catch(() => undefined),
    ),
  );

  return { ...meeting, id: ref.id };
}

async function buildInvitedReps(
  db: Firestore,
  locationId: string,
  blockId: string,
  blockMap: Map<string, { name: string }>,
  blockName: string,
  prevAttendedIds: Set<string> = new Set(),
) {
  const repsCol = hostelCol(db, locationId, "hostelReps");
  const repsSnap = await (blockId ? repsCol.where("blockId", "==", blockId) : repsCol).get();
  const reps = repsSnap.docs.map((d) => withId<HostelRep>(d));
  if (reps.length === 0) {
    throw new HostelRefused("NO_REPS", `No Hostel Representatives are appointed${blockId ? ` in ${blockName}` : ""}.`, 400);
  }

  const studentSnaps = await Promise.all(
    reps.map((r) => db.collection("colleges").doc(r.collegeId).collection("students").doc(r.studentId).get()),
  );

  const invitedReps: HostelRepAttendeeSnapshot[] = [];
  const notifyByCollege = new Map<string, string[]>();

  reps.forEach((rep, i) => {
    const uid = studentSnaps[i].exists ? (studentSnaps[i].data() as { uid?: string }).uid : undefined;
    invitedReps.push({
      repId: rep.id,
      collegeId: rep.collegeId,
      studentId: rep.studentId,
      ...(uid ? { studentUid: uid } : {}),
      name: rep.name,
      regdNo: rep.regdNo,
      blockId: rep.blockId,
      blockName: blockMap.get(rep.blockId)?.name ?? "",
      attended: prevAttendedIds.has(rep.id),
    });
    if (uid) {
      const list = notifyByCollege.get(rep.collegeId) ?? [];
      list.push(uid);
      notifyByCollege.set(rep.collegeId, list);
    }
  });

  return { invitedReps, notifyByCollege };
}

export async function updateRepMeetingDetails(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  id: string,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelRepMeeting> {
  if (actor.role !== "WARDEN" && actor.role !== "DEPUTY_CHIEF_WARDEN") throw MEETING_MANAGER_ONLY();
  const clean = cleanRepMeetingInput(raw);
  if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);
  const v = clean.value;
  if (isPastMeetingDateTime(v.date, v.time, now)) {
    throw new HostelRefused("PAST_TIME", "Cannot postpone or schedule an HR meeting to a past date or time.", 400);
  }

  const blocks = await listBlocks(db, locationId);
  const blockMap = new Map(blocks.map((b) => [b.id, b]));
  if (actor.role === "WARDEN" && !v.blockId) {
    throw new HostelRefused("BAD_INPUT", "Select one of your assigned hostel blocks.", 400);
  }
  if (v.blockId) {
    const block = blockMap.get(v.blockId);
    if (!block) throw NOT_FOUND("Block");
    if (actor.role === "WARDEN" && !canWorkOnBlock(actor, block)) throw NO_BLOCK_ACCESS();
  }
  const blockName = v.blockId ? (blockMap.get(v.blockId)?.name ?? "") : "All Hostel Blocks";

  const ref = hostelCol(db, locationId, "hostelRepMeetings").doc(id);
  const curSnap = await ref.get();
  if (!curSnap.exists) throw NOT_FOUND("HR meeting");
  const cur = withId<HostelRepMeeting>(curSnap);

  const allowedBlocks = actor.role === "WARDEN"
    ? new Set(blocks.filter((b) => canWorkOnBlock(actor, b)).map((b) => b.id))
    : null;
  if (allowedBlocks && (!cur.blockId || !allowedBlocks.has(cur.blockId))) {
    throw NO_BLOCK_ACCESS();
  }
  if (cur.sharedWithAdmin) {
    throw new HostelRefused("ALREADY_SHARED", "Shared meeting reports cannot be edited.", 400);
  }
  if (hasMeetingStarted(cur.date, cur.time, now)) {
    throw new HostelRefused(
      "MEETING_STARTED",
      "This meeting's scheduled time has already passed and can no longer be edited or postponed.",
      400,
    );
  }

  const prevAttended = new Set(cur.invitedReps.filter((r) => r.attended).map((r) => r.repId));
  const { invitedReps, notifyByCollege } = await buildInvitedReps(db, locationId, v.blockId, blockMap, blockName, prevAttended);

  const patch: Record<string, unknown> = {
    title: v.title,
    date: v.date,
    time: v.time,
    venue: v.venue,
    agenda: v.agenda,
    blockId: v.blockId,
    blockName,
    invitedReps,
    updatedAtMs: now,
  };
  await ref.update(patch);

  if (cur.date !== v.date || cur.time !== v.time || cur.venue !== v.venue || cur.title !== v.title || cur.blockId !== v.blockId) {
    await Promise.all(
      [...notifyByCollege.entries()].map(([collegeId, uids]) =>
        batchNotify(
          db,
          collegeId,
          uids,
          "HOSTEL_REP_MEETING",
          `HR Meeting Updated: ${v.title}`,
          `${v.date} at ${v.time} · Venue: ${v.venue}`,
          "/student/hostel-rep",
        ).catch(() => undefined),
      ),
    );
  }

  return { ...cur, ...patch } as HostelRepMeeting;
}

export async function deleteRepMeeting(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  id: string,
  now: number = Date.now(),
): Promise<void> {
  if (actor.role !== "WARDEN" && actor.role !== "DEPUTY_CHIEF_WARDEN") throw MEETING_MANAGER_ONLY();
  const ref = hostelCol(db, locationId, "hostelRepMeetings").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw NOT_FOUND("HR meeting");
  const cur = withId<HostelRepMeeting>(snap);
  if (actor.role === "WARDEN") {
    const blocks = await listBlocks(db, locationId);
    const allowedBlocks = new Set(blocks.filter((b) => canWorkOnBlock(actor, b)).map((b) => b.id));
    if (!cur.blockId || !allowedBlocks.has(cur.blockId)) throw NO_BLOCK_ACCESS();
  }
  if (cur.sharedWithAdmin) {
    throw new HostelRefused("ALREADY_SHARED", "Shared meeting reports cannot be deleted.", 400);
  }
  if (hasMeetingStarted(cur.date, cur.time, now)) {
    throw new HostelRefused("MEETING_STARTED", "Meetings whose scheduled time has passed cannot be deleted.", 400);
  }
  await ref.delete();
}

export async function updateRepMeetingMinutes(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  id: string,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelRepMeeting> {
  if (actor.role !== "WARDEN" && actor.role !== "DEPUTY_CHIEF_WARDEN") throw MEETING_MANAGER_ONLY();
  const clean = cleanRepMeetingMinutesInput(raw);
  if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);
  const v = clean.value;

  const ref = hostelCol(db, locationId, "hostelRepMeetings").doc(id);
  const blocks = await listBlocks(db, locationId);
  const blockMap = new Map(blocks.map((b) => [b.id, b]));
  const allowedBlocks = actor.role === "WARDEN" ? new Set(blocks.filter((b) => canWorkOnBlock(actor, b)).map((b) => b.id)) : null;

  const updated = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw NOT_FOUND("HR meeting");
    const cur = withId<HostelRepMeeting>(snap);
    if (allowedBlocks && (!cur.blockId || !allowedBlocks.has(cur.blockId))) {
      throw NO_BLOCK_ACCESS();
    }
    if (cur.sharedWithAdmin) {
      throw new HostelRefused("ALREADY_SHARED", "Attendance and notes have already been shared with Administration.", 400);
    }
    if (!hasMeetingStarted(cur.date, cur.time, now)) {
      throw new HostelRefused(
        "MEETING_NOT_STARTED",
        "Attendance and meeting notes can only be recorded after the scheduled meeting time starts.",
        400,
      );
    }

    // Include any current HRs in the target block(s) who were appointed after scheduling.
    const repsCol = hostelCol(db, locationId, "hostelReps");
    const repsSnap = await (cur.blockId ? repsCol.where("blockId", "==", cur.blockId) : repsCol).get();
    const byRepId = new Map(cur.invitedReps.map((r) => [r.repId, r]));
    for (const doc of repsSnap.docs) {
      const r = withId<HostelRep>(doc);
      if (!byRepId.has(r.id)) {
        byRepId.set(r.id, {
          repId: r.id,
          collegeId: r.collegeId,
          studentId: r.studentId,
          name: r.name,
          regdNo: r.regdNo,
          blockId: r.blockId,
          blockName: blockMap.get(r.blockId)?.name ?? "",
          attended: false,
        });
      }
    }

    const attendedSet = new Set(v.attendedRepIds);
    const invitedReps = [...byRepId.values()].map((r) => ({ ...r, attended: attendedSet.has(r.repId) }));
    const sharedWithAdmin = cur.sharedWithAdmin || v.shareWithAdmin;

    const patch: Record<string, unknown> = {
      invitedReps,
      meetingNotes: v.meetingNotes,
      sharedWithAdmin,
      updatedAtMs: now,
      ...(v.shareWithAdmin
        ? {
            sharedAtMs: cur.sharedAtMs ?? now,
            sharedByUid: cur.sharedByUid ?? actor.uid,
            sharedByName: cur.sharedByName ?? actor.name,
            sharedByRole: cur.sharedByRole ?? actor.role,
          }
        : {}),
    };
    tx.update(ref, patch);
    return { ...cur, ...patch } as HostelRepMeeting;
  });

  if (v.shareWithAdmin) {
    const adminSnap = await db
      .collection("locations")
      .doc(locationId)
      .collection("locationUsers")
      .where("role", "==", "ADMINISTRATION")
      .get();
    const adminUids = adminSnap.docs
      .filter((d) => (d.data() as { isActive?: boolean }).isActive !== false)
      .map((d) => d.id);
    const attendedCount = updated.invitedReps.filter((r) => r.attended).length;
    await notifyLocationUsers(
      db,
      locationId,
      adminUids,
      "HOSTEL_REP_MEETING_MINUTES",
      `HR Meeting Notes Shared: ${updated.title}`,
      `${actor.name} shared notes from ${updated.date} (${attendedCount}/${updated.invitedReps.length} HRs attended).`,
      "/administration/hostel/wardens?tab=rep-meetings",
    );
  }

  return updated;
}
