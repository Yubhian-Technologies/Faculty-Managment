import { beforeEach, describe, expect, it } from "vitest";
import { fakeFs } from "@/lib/testing/fakeFirestore.testutil";
import type { Actor } from "./access";
import {
  addAction, answerProposal, cancelMeeting, closeMeeting, createMeeting, decideMeeting, editAction, getMeetingDetail, listMeetings,
  listMyActions, loadConfig, MeetingError, planMeeting, removeAction, resolveFaculty, reviewAction, saveConfig, saveRecord,
  submitAction, type Ctx,
} from "./server";

// The whole meeting lifecycle against an in-memory Firestore: request -> decision -> plan -> minutes -> action items
// with the submit / return / accept loop -> closed. Each block also pins who is refused and what a stale or repeated
// click does, since those are the paths that break in production.

const C = "c1";
const DEPT = { id: "d-cse", name: "Computer Science" };
const day = (today: string): Ctx => ({ today, now: new Date(`${today}T09:00:00Z`) });
const BEFORE = day("2026-12-10"); // the meeting is on 2026-12-12
const ON_DAY = day("2026-12-12");
const AFTER = day("2026-12-20");

const hod: Actor = { uid: "hod1", name: "Dr. Rao", role: "HOD", departmentIds: [DEPT.id] };
const otherHod: Actor = { uid: "hod2", name: "Dr. Sen", role: "HOD", departmentIds: ["d-ece"] };
const principal: Actor = { uid: "p1", name: "Principal", role: "PRINCIPAL", departmentIds: [] };
const vp: Actor = { uid: "vp1", name: "VP", role: "VICE_PRINCIPAL", departmentIds: [] };
const mgmt: Actor = { uid: "m1", name: "Management", role: "MANAGEMENT", departmentIds: [] };
const faculty = (uid: string, name: string): Actor => ({ uid, name, role: "PANEL_MEMBER", departmentIds: [] });
const coord = faculty("f1", "Anita");
const f2 = faculty("f2", "Bala");
const f3 = faculty("f3", "Chitra");
const stranger = faculty("f9", "Outsider");

const fac = (uid: string, name: string, department = DEPT.name, status = "ACTIVE") => ({ userUid: uid, legalName: name, honorific: "", department, status });

const request = (over: Record<string, unknown> = {}) => ({
  typeId: "general", title: "Department Review", date: "2026-12-12", startTime: "10:00", endTime: "11:00", mode: "IN_PERSON",
  venue: "Seminar Hall", agenda: [{ title: "Results" }, { title: "Admissions" }], ...over,
});

type Fs = FirebaseFirestore.Firestore;

function world() {
  const { db, firestore } = fakeFs({
    [`colleges/${C}/facultyMembers/a`]: fac("f1", "Anita"),
    [`colleges/${C}/facultyMembers/b`]: fac("f2", "Bala"),
    [`colleges/${C}/facultyMembers/c`]: fac("f3", "Chitra"),
    [`colleges/${C}/facultyMembers/d`]: fac("f4", "Resigned One", DEPT.name, "RESIGNED"),
    [`colleges/${C}/facultyMembers/e`]: fac("f5", "Other Dept", "Electronics"),
  });
  return { db, fs: firestore };
}

async function requested(fs: Fs, over: Record<string, unknown> = {}) {
  return (await createMeeting(fs, C, hod, DEPT, request(over), BEFORE)).data;
}
async function accepted(fs: Fs) {
  const m = await requested(fs);
  await decideMeeting(fs, C, principal, m.id, { decision: "ACCEPT" }, BEFORE);
  return m.id;
}
async function planned(fs: Fs) {
  const id = await accepted(fs);
  await planMeeting(fs, C, hod, id, { coordinatorUid: "f1", participantUids: ["f2", "f3"] }, BEFORE);
  return id;
}
const MINUTES = { sections: { mom: "Discussed results" }, attendance: { hod1: "PRESENT", f1: "PRESENT", f2: "PRESENT", f3: "ABSENT" } };
/** A held meeting with no action items yet: the minutes were submitted on the day. */
async function held(fs: Fs) {
  const id = await planned(fs);
  await saveRecord(fs, C, coord, id, { ...MINUTES, rev: 0, submit: true, sections: { mom: "Discussed", targets: [{ id: "t1", text: "90% pass" }] } }, ON_DAY);
  return id;
}
const actionBody = (over: Record<string, unknown> = {}) => ({
  title: "Prepare NBA file", assigneeUid: "f2", deadline: "2026-12-18", responsibility: "Criterion 4",
  mappings: [{ label: "Target", value: "NBA" }], ...over,
});

async function fails(p: Promise<unknown>, status: number, code?: string) {
  const err = await p.then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(MeetingError);
  expect((err as MeetingError).status).toBe(status);
  if (code) expect((err as MeetingError).code).toBe(code);
  return err as MeetingError;
}

let w: ReturnType<typeof world>;
beforeEach(() => { w = world(); });

describe("request", () => {
  it("an HOD raises a request for their own department; Principal and VP are told", async () => {
    const out = await createMeeting(w.fs, C, hod, DEPT, request(), BEFORE);
    expect(out.data).toMatchObject({ status: "REQUESTED", hodUid: "hod1", departmentName: DEPT.name, rev: 1, actionTotal: 0, participantUids: ["hod1"] });
    expect(out.notices[0]).toMatchObject({ toRoles: ["PRINCIPAL", "VICE_PRINCIPAL"], type: "MEETING_REQUESTED" });
    expect(w.db.get(`colleges/${C}/meetings/${out.data.id}`)).toMatchObject({ title: "Department Review" });
  });
  it("is refused for non-HODs, other departments and bad input, and writes nothing", async () => {
    await fails(createMeeting(w.fs, C, principal, DEPT, request(), BEFORE), 403);
    await fails(createMeeting(w.fs, C, coord, DEPT, request(), BEFORE), 403);
    await fails(createMeeting(w.fs, C, otherHod, DEPT, request(), BEFORE), 403);
    await fails(createMeeting(w.fs, C, hod, DEPT, request({ date: "2026-12-01" }), BEFORE), 400, "INVALID");
    await fails(createMeeting(w.fs, C, hod, DEPT, request({ agenda: [] }), BEFORE), 400);
    expect(w.db.writeLog.filter((x) => x.path.includes("/meetings/"))).toHaveLength(0);
  });
});

describe("decision (Principal / VP)", () => {
  it("accepting moves the meeting on and tells the HOD", async () => {
    const m = await requested(w.fs);
    const out = await decideMeeting(w.fs, C, vp, m.id, { decision: "ACCEPT" }, BEFORE);
    expect(out.data).toMatchObject({ status: "ACCEPTED", rev: 2, decision: { byName: "VP", decision: "ACCEPT" } });
    expect(out.notices[0].toUids).toEqual(["hod1"]);
  });
  it("the first decision wins; the second person gets a 409 naming who decided", async () => {
    const m = await requested(w.fs);
    await decideMeeting(w.fs, C, principal, m.id, { decision: "ACCEPT" }, BEFORE);
    const err = await fails(decideMeeting(w.fs, C, vp, m.id, { decision: "DECLINE", remark: "No" }, BEFORE), 409, "ALREADY_DECIDED");
    expect(err.message).toContain("Principal");
  });
  it("two simultaneous decisions: exactly one succeeds", async () => {
    const m = await requested(w.fs);
    const results = await Promise.allSettled([
      decideMeeting(w.fs, C, principal, m.id, { decision: "ACCEPT" }, BEFORE),
      decideMeeting(w.fs, C, vp, m.id, { decision: "ACCEPT" }, BEFORE),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });
  it("only Principal / VP decide; decline needs a reason; a missing meeting is 404", async () => {
    const m = await requested(w.fs);
    await fails(decideMeeting(w.fs, C, hod, m.id, { decision: "ACCEPT" }, BEFORE), 403);
    await fails(decideMeeting(w.fs, C, mgmt, m.id, { decision: "ACCEPT" }, BEFORE), 403);
    await fails(decideMeeting(w.fs, C, principal, m.id, { decision: "DECLINE" }, BEFORE), 400);
    await fails(decideMeeting(w.fs, C, principal, "nope", { decision: "ACCEPT" }, BEFORE), 404, "NOT_FOUND");
  });
  it("a proposed time: the HOD accepts it (date moves) or withdraws (cancelled)", async () => {
    const a = await requested(w.fs);
    await decideMeeting(w.fs, C, principal, a.id, { decision: "PROPOSE", remark: "Exam week", date: "2026-12-15", startTime: "14:00" }, BEFORE);
    await fails(answerProposal(w.fs, C, otherHod, a.id, { accept: true }, BEFORE), 403);
    const ok = await answerProposal(w.fs, C, hod, a.id, { accept: true }, BEFORE);
    expect(ok.data).toMatchObject({ status: "ACCEPTED", date: "2026-12-15", startTime: "14:00", endTime: "" }); // the old 11:00 end is before 14:00
    await fails(answerProposal(w.fs, C, hod, a.id, { accept: true }, BEFORE), 409, "NO_PROPOSAL");

    const b = await requested(w.fs);
    await decideMeeting(w.fs, C, principal, b.id, { decision: "PROPOSE", remark: "Busy", date: "2026-12-15", startTime: "14:00" }, BEFORE);
    await fails(answerProposal(w.fs, C, hod, b.id, { accept: false }, BEFORE), 400);
    expect((await answerProposal(w.fs, C, hod, b.id, { accept: false, reason: "Cannot move" }, BEFORE)).data.status).toBe("CANCELLED");
  });
});

describe("cancel", () => {
  it("the HOD cancels with a reason; a waiting request tells Principal/VP, a planned one tells the people", async () => {
    const m = await requested(w.fs);
    await fails(cancelMeeting(w.fs, C, hod, m.id, {}, BEFORE), 400);
    const waiting = await cancelMeeting(w.fs, C, hod, m.id, { reason: "Clash" }, BEFORE);
    expect(waiting.notices[0].toRoles).toEqual(["PRINCIPAL", "VICE_PRINCIPAL"]);

    const id = await planned(w.fs);
    const out = await cancelMeeting(w.fs, C, hod, id, { reason: "Postponed" }, BEFORE);
    expect(out.data.status).toBe("CANCELLED");
    expect(out.notices[0].toUids?.sort()).toEqual(["f1", "f2", "f3"]);
    await fails(cancelMeeting(w.fs, C, hod, id, { reason: "Again" }, BEFORE), 409, "BAD_STATE");
  });
  it("is refused for another HOD and once the minutes are submitted", async () => {
    const id = await held(w.fs);
    await fails(cancelMeeting(w.fs, C, otherHod, id, { reason: "x" }, ON_DAY), 403);
    await fails(cancelMeeting(w.fs, C, hod, id, { reason: "x" }, ON_DAY), 409, "BAD_STATE");
  });
  it("is refused when action items already exist", async () => {
    const id = await planned(w.fs);
    await addAction(w.fs, C, coord, id, actionBody(), ON_DAY);
    await fails(cancelMeeting(w.fs, C, hod, id, { reason: "x" }, ON_DAY), 409, "HAS_ACTIONS");
  });
});

describe("plan: coordinator + faculty", () => {
  it("picks active faculty of the department; everyone named is told", async () => {
    const id = await accepted(w.fs);
    const out = await planMeeting(w.fs, C, hod, id, { coordinatorUid: "f1", participantUids: ["f2", "f3", "f1"] }, BEFORE);
    expect(out.data).toMatchObject({ status: "PLANNED", coordinatorUid: "f1", coordinator: { name: "Anita" } });
    expect(out.data.participantUids.sort()).toEqual(["f1", "f2", "f3", "hod1"]);
    expect(out.data.participants.map((p) => p.uid)).toEqual(["f2", "f3"]); // the coordinator is not listed twice
    expect(out.data.coordinatorHistory).toEqual([expect.objectContaining({ fromUid: null, toUid: "f1", byName: "Dr. Rao", reason: "Assigned" })]);
    expect(out.notices.map((n) => n.type).sort()).toEqual(["MEETING_COORDINATOR_CHANGED", "MEETING_PLANNED"]);
  });
  it("refuses people who are resigned, from another department, unknown, or the wrong HOD / a request not yet accepted", async () => {
    const id = await accepted(w.fs);
    await fails(planMeeting(w.fs, C, hod, id, { coordinatorUid: "f4", participantUids: [] }, BEFORE), 400);
    await fails(planMeeting(w.fs, C, hod, id, { coordinatorUid: "f1", participantUids: ["f5"] }, BEFORE), 400);
    await fails(planMeeting(w.fs, C, hod, id, { coordinatorUid: "ghost", participantUids: [] }, BEFORE), 400);
    await fails(planMeeting(w.fs, C, otherHod, id, { coordinatorUid: "f1", participantUids: [] }, BEFORE), 403);
    await fails(planMeeting(w.fs, C, principal, id, { coordinatorUid: "f1", participantUids: [] }, BEFORE), 403);
    const fresh = await requested(w.fs);
    await fails(planMeeting(w.fs, C, hod, fresh.id, { coordinatorUid: "f1", participantUids: [] }, BEFORE), 409, "BAD_STATE");
  });
  it("replacing the coordinator needs a reason and is logged with who / when / why", async () => {
    const id = await planned(w.fs);
    await fails(planMeeting(w.fs, C, hod, id, { coordinatorUid: "f2", participantUids: ["f1", "f3"] }, AFTER), 400);
    const out = await planMeeting(w.fs, C, hod, id, { coordinatorUid: "f2", participantUids: ["f1", "f3"], reason: "Anita is on leave" }, AFTER);
    expect(out.data.coordinator?.uid).toBe("f2");
    expect(out.data.coordinatorHistory).toHaveLength(2);
    expect(out.data.coordinatorHistory[1]).toMatchObject({ fromUid: "f1", fromName: "Anita", toUid: "f2", toName: "Bala", reason: "Anita is on leave", at: AFTER.now.toISOString() });
    const types = out.notices.map((n) => `${n.type}:${n.toUids}`);
    expect(types).toContain("MEETING_COORDINATOR_CHANGED:f2");
    expect(types).toContain("MEETING_COORDINATOR_CHANGED:f1"); // the old coordinator, still in the meeting
  });
  it("changing only the faculty list leaves the coordinator history as it was", async () => {
    const id = await planned(w.fs);
    const out = await planMeeting(w.fs, C, hod, id, { coordinatorUid: "f1", participantUids: ["f2"] }, BEFORE);
    expect(out.data.coordinatorHistory).toHaveLength(1);
    expect(out.notices.map((n) => n.type)).toEqual(["MEETING_REMOVED"]);
  });
  it("can't remove someone who still has an unfinished action item", async () => {
    const id = await held(w.fs);
    const a = (await addAction(w.fs, C, coord, id, actionBody(), ON_DAY)).data;
    await addAction(w.fs, C, coord, id, actionBody({ title: "Other", assigneeUid: "f3" }), ON_DAY);
    const err = await fails(planMeeting(w.fs, C, hod, id, { coordinatorUid: "f1", participantUids: ["f3"] }, ON_DAY), 409, "HAS_OPEN_ACTIONS");
    expect(err.message).toContain("Bala");
    await submitAction(w.fs, C, f2, a.id, { summary: "Done" }, ON_DAY);
    await reviewAction(w.fs, C, coord, a.id, { decision: "ACCEPT", rev: 2 }, ON_DAY);
    const ok = await planMeeting(w.fs, C, hod, id, { coordinatorUid: "f1", participantUids: ["f3"] }, ON_DAY);
    expect(ok.data.participants.map((p) => p.uid)).toEqual(["f3"]);
  });
  it("a held meeting can still get a new coordinator", async () => {
    const id = await held(w.fs);
    await addAction(w.fs, C, coord, id, actionBody({ assigneeUid: "f3" }), ON_DAY);
    const out = await planMeeting(w.fs, C, hod, id, { coordinatorUid: "f2", participantUids: ["f1", "f3"], reason: "Transferred" }, AFTER);
    expect(out.data.status).toBe("HELD");
    expect(out.data.coordinator?.uid).toBe("f2");
  });
});

describe("minutes", () => {
  it("open on the meeting day, not before; only the coordinator writes", async () => {
    const id = await planned(w.fs);
    await fails(saveRecord(w.fs, C, coord, id, { ...MINUTES, rev: 0 }, BEFORE), 409, "NOT_YET");
    await fails(saveRecord(w.fs, C, f2, id, { ...MINUTES, rev: 0 }, ON_DAY), 403);
    await fails(saveRecord(w.fs, C, hod, id, { ...MINUTES, rev: 0 }, ON_DAY), 403);
    const out = await saveRecord(w.fs, C, coord, id, { ...MINUTES, rev: 0 }, ON_DAY);
    expect(out.data.record).toMatchObject({ status: "DRAFT", rev: 1 });
    expect(out.data.meeting.status).toBe("PLANNED");
  });
  it("a stale revision is refused and nothing is overwritten", async () => {
    const id = await planned(w.fs);
    await saveRecord(w.fs, C, coord, id, { ...MINUTES, rev: 0, sections: { mom: "First" } }, ON_DAY);
    await fails(saveRecord(w.fs, C, coord, id, { ...MINUTES, rev: 0, sections: { mom: "Second" } }, ON_DAY), 409, "STALE");
    expect(w.db.get(`colleges/${C}/meetings/${id}/record/main`)).toMatchObject({ sections: { mom: "First" } });
  });
  it("submitting needs the MoM and everyone's attendance; item owners must be in the meeting", async () => {
    const id = await planned(w.fs);
    await fails(saveRecord(w.fs, C, coord, id, { rev: 0, submit: true, sections: {}, attendance: MINUTES.attendance }, ON_DAY), 400);
    await fails(saveRecord(w.fs, C, coord, id, { rev: 0, submit: true, sections: { mom: "x" }, attendance: { f1: "PRESENT" } }, ON_DAY), 400);
    await fails(saveRecord(w.fs, C, coord, id, { rev: 0, sections: { mom: "x", targets: [{ text: "T", ownerUid: "f9" }] } }, ON_DAY), 400);
  });
  it("submitting holds the meeting, locks the minutes and tells everyone else", async () => {
    const id = await planned(w.fs);
    const out = await saveRecord(w.fs, C, coord, id, { ...MINUTES, rev: 0, submit: true }, ON_DAY);
    expect(out.data.meeting.status).toBe("HELD"); // no action items yet: the coordinator may still add some
    expect(out.data.meeting.heldAt).toBeDefined();
    expect(out.notices[0]).toMatchObject({ type: "MEETING_RECORD_SUBMITTED" });
    expect(out.notices[0].toUids?.sort()).toEqual(["f2", "f3", "hod1"]);
    await fails(saveRecord(w.fs, C, coord, id, { ...MINUTES, rev: 1 }, ON_DAY), 409, "LOCKED");
  });
  it("with action items already added on the day, submitting leaves it HELD", async () => {
    const id = await planned(w.fs);
    await addAction(w.fs, C, coord, id, actionBody(), ON_DAY);
    expect((await saveRecord(w.fs, C, coord, id, { ...MINUTES, rev: 0, submit: true }, ON_DAY)).data.meeting.status).toBe("HELD");
  });
});

describe("closing (HOD only)", () => {
  it("only the HOD closes a held meeting; the coordinator and others can't; not twice", async () => {
    const id = await held(w.fs);
    await fails(closeMeeting(w.fs, C, f2, id, ON_DAY), 403);
    await fails(closeMeeting(w.fs, C, principal, id, ON_DAY), 403);
    await fails(closeMeeting(w.fs, C, coord, id, ON_DAY), 403);
    const out = await closeMeeting(w.fs, C, hod, id, ON_DAY);
    expect(out.data).toMatchObject({ status: "CLOSED" });
    expect(out.data.closedAt).toBeDefined();
    await fails(closeMeeting(w.fs, C, hod, id, ON_DAY), 409, "BAD_STATE");
  });
  it("is refused before the minutes are in and while an action item is still open", async () => {
    const early = await planned(w.fs);
    await fails(closeMeeting(w.fs, C, hod, early, ON_DAY), 409, "BAD_STATE");
    const id = await held(w.fs);
    await addAction(w.fs, C, coord, id, actionBody(), ON_DAY);
    await fails(closeMeeting(w.fs, C, hod, id, ON_DAY), 409, "OPEN_ACTIONS");
  });
});

describe("action items", () => {
  it("the coordinator maps an item to a faculty member with deadline, responsibility and any mappings; counters follow", async () => {
    const id = await held(w.fs);
    const out = await addAction(w.fs, C, coord, id, actionBody({ linkedItemIds: ["t1"], mappings: [{ label: "Target", value: "NBA" }, { label: "Course", value: "CSE-A" }] }), ON_DAY);
    expect(out.data).toMatchObject({ status: "ASSIGNED", assigneeName: "Bala", assignedByName: "Anita", rev: 1, linkedItemIds: ["t1"], meetingTitle: "Department Review" });
    expect(out.data.mappings).toHaveLength(2);
    expect(out.notices[0]).toMatchObject({ toUids: ["f2"], type: "MEETING_ACTION_ASSIGNED" });
    expect(w.db.get(`colleges/${C}/meetings/${id}`)).toMatchObject({ actionTotal: 1 });
  });
  it("refuses: not the coordinator, before the day, assignee outside the meeting, bad link, bad deadline", async () => {
    const early = await planned(w.fs);
    await fails(addAction(w.fs, C, coord, early, actionBody(), BEFORE), 409, "BAD_STATE");
    const id = await held(w.fs);
    await fails(addAction(w.fs, C, hod, id, actionBody(), ON_DAY), 403);
    await fails(addAction(w.fs, C, f2, id, actionBody(), ON_DAY), 403);
    await fails(addAction(w.fs, C, coord, id, actionBody({ assigneeUid: "f9" }), ON_DAY), 400);
    await fails(addAction(w.fs, C, coord, id, actionBody({ assigneeUid: "hod1" }), ON_DAY), 400); // the HOD is not given work
    await fails(addAction(w.fs, C, coord, id, actionBody({ linkedItemIds: ["nope"] }), ON_DAY), 400);
    await fails(addAction(w.fs, C, coord, id, actionBody({ deadline: "2026-12-01" }), ON_DAY), 400);
  });
  it("edit needs the current revision and only while not submitted; remove only before submission", async () => {
    const id = await held(w.fs);
    const a = (await addAction(w.fs, C, coord, id, actionBody(), ON_DAY)).data;
    await fails(editAction(w.fs, C, coord, a.id, { ...actionBody({ title: "New" }), rev: 5 }, ON_DAY), 409, "STALE");
    const edited = await editAction(w.fs, C, hod, a.id, { ...actionBody({ title: "New title", assigneeUid: "f3" }), rev: 1 }, ON_DAY);
    expect(edited.data).toMatchObject({ title: "New title", assigneeName: "Chitra", rev: 2 });
    expect(edited.notices[0]).toMatchObject({ toUids: ["f3"], title: "New Action Item" });
    await fails(editAction(w.fs, C, f3, a.id, { ...actionBody(), rev: 2 }, ON_DAY), 403);
    await submitAction(w.fs, C, f3, a.id, { summary: "Done" }, ON_DAY);
    await fails(editAction(w.fs, C, coord, a.id, { ...actionBody(), rev: 3 }, ON_DAY), 409, "BAD_STATE");
    await fails(removeAction(w.fs, C, coord, a.id, ON_DAY), 409, "BAD_STATE");
  });
  it("removing an unsubmitted item lowers the total and tells the assignee", async () => {
    const id = await held(w.fs);
    const a = (await addAction(w.fs, C, coord, id, actionBody(), ON_DAY)).data;
    const out = await removeAction(w.fs, C, hod, a.id, ON_DAY);
    expect(out.notices[0].toUids).toEqual(["f2"]);
    expect(w.db.get(`colleges/${C}/meetingActions/${a.id}`)).toBeUndefined();
    expect(w.db.get(`colleges/${C}/meetings/${id}`)).toMatchObject({ actionTotal: 0, status: "HELD" });
  });
});

describe("submit -> return -> revise -> accept", () => {
  async function withAction() {
    const id = await held(w.fs);
    const a = (await addAction(w.fs, C, coord, id, actionBody(), ON_DAY)).data;
    await addAction(w.fs, C, coord, id, actionBody({ title: "Second", assigneeUid: "f3" }), ON_DAY);
    return { id, a };
  }
  it("only the assignee submits; a summary is required; a second submit while waiting is refused", async () => {
    const { a } = await withAction();
    await fails(submitAction(w.fs, C, f3, a.id, { summary: "Mine" }, ON_DAY), 403);
    await fails(submitAction(w.fs, C, coord, a.id, { summary: "Mine" }, ON_DAY), 403);
    await fails(submitAction(w.fs, C, f2, a.id, { summary: "  " }, ON_DAY), 400);
    const out = await submitAction(w.fs, C, f2, a.id, { summary: "Collected all files" }, ON_DAY);
    expect(out.data).toMatchObject({ status: "SUBMITTED", rev: 2 });
    expect(out.data.rounds).toEqual([expect.objectContaining({ no: 1, kind: "SUBMITTED", byName: "Bala", text: "Collected all files" })]);
    expect(out.notices[0].toUids?.sort()).toEqual(["f1", "hod1"]); // the coordinator and the HOD review
    await fails(submitAction(w.fs, C, f2, a.id, { summary: "Again" }, ON_DAY), 409, "BAD_STATE");
  });
  it("submitting after the deadline is allowed and stamped late", async () => {
    const { a } = await withAction();
    const late = await submitAction(w.fs, C, f2, a.id, { summary: "Finished late" }, AFTER);
    expect(late.data.rounds[0].late).toBe(true);
    const second = (await listMyActions(w.fs, C, "f3", "open", {})).items[0];
    expect((await submitAction(w.fs, C, f3, second.id, { summary: "On time" }, ON_DAY)).data.rounds[0].late).toBeUndefined();
  });
  it("only the coordinator or the HOD review; Principal, other faculty and the assignee cannot", async () => {
    const { a } = await withAction();
    await submitAction(w.fs, C, f2, a.id, { summary: "Done" }, ON_DAY);
    for (const who of [principal, vp, mgmt, f2, f3, otherHod]) await fails(reviewAction(w.fs, C, who, a.id, { decision: "ACCEPT", rev: 2 }, ON_DAY), 403);
  });
  it("returning needs a remark; the faculty revise and resubmit; the history keeps every round", async () => {
    const { a, id } = await withAction();
    await submitAction(w.fs, C, f2, a.id, { summary: "First try" }, ON_DAY);
    expect(w.db.get(`colleges/${C}/meetings/${id}`)).toMatchObject({ actionAwaiting: 1 });
    await fails(reviewAction(w.fs, C, coord, a.id, { decision: "RETURN", rev: 2 }, ON_DAY), 400);
    const back = await reviewAction(w.fs, C, hod, a.id, { decision: "RETURN", remark: "Add the lab files", rev: 2 }, ON_DAY);
    expect(back.data.status).toBe("RETURNED");
    expect(back.notices[0]).toMatchObject({ toUids: ["f2"], type: "MEETING_ACTION_RETURNED" });
    expect(back.notices[0].message).toContain("Add the lab files");
    expect(w.db.get(`colleges/${C}/meetings/${id}`)).toMatchObject({ actionAwaiting: 0 });

    await submitAction(w.fs, C, f2, a.id, { summary: "Added lab files" }, ON_DAY);
    const ok = await reviewAction(w.fs, C, coord, a.id, { decision: "ACCEPT", rev: 4 }, ON_DAY);
    expect(ok.data.status).toBe("ACCEPTED");
    expect(ok.data.rounds.map((r) => r.kind)).toEqual(["SUBMITTED", "RETURNED", "SUBMITTED", "ACCEPTED"]);
    expect(w.db.get(`colleges/${C}/meetings/${id}`)).toMatchObject({ actionDone: 1, actionAwaiting: 0, status: "HELD" });
  });
  it("reviewing a summary that changed after you opened it is refused (stale)", async () => {
    const { a } = await withAction();
    await submitAction(w.fs, C, f2, a.id, { summary: "v1" }, ON_DAY);
    await fails(reviewAction(w.fs, C, coord, a.id, { decision: "ACCEPT", rev: 1 }, ON_DAY), 409, "STALE");
  });
  it("reviewing before anything is submitted, or after acceptance, is refused", async () => {
    const { a } = await withAction();
    await fails(reviewAction(w.fs, C, coord, a.id, { decision: "ACCEPT", rev: 1 }, ON_DAY), 409, "BAD_STATE");
    await submitAction(w.fs, C, f2, a.id, { summary: "ok" }, ON_DAY);
    await reviewAction(w.fs, C, coord, a.id, { decision: "ACCEPT", rev: 2 }, ON_DAY);
    await fails(reviewAction(w.fs, C, coord, a.id, { decision: "RETURN", remark: "x", rev: 3 }, ON_DAY), 409, "BAD_STATE");
    await fails(submitAction(w.fs, C, f2, a.id, { summary: "again" }, ON_DAY), 409, "BAD_STATE");
  });
  it("accepting the last action item does not close the meeting; the HOD closes it", async () => {
    const { id } = await withAction();
    const mine = (await listMyActions(w.fs, C, "f2", "open", {})).items[0];
    const theirs = (await listMyActions(w.fs, C, "f3", "open", {})).items[0];
    await submitAction(w.fs, C, f2, mine.id, { summary: "a" }, ON_DAY);
    await submitAction(w.fs, C, f3, theirs.id, { summary: "b" }, ON_DAY);
    const first = await reviewAction(w.fs, C, coord, mine.id, { decision: "ACCEPT", rev: 2 }, ON_DAY);
    expect(first.notices.map((n) => n.type)).toEqual(["MEETING_ACTION_ACCEPTED"]);
    const last = await reviewAction(w.fs, C, coord, theirs.id, { decision: "ACCEPT", rev: 2 }, ON_DAY);
    expect(last.notices.map((n) => n.type)).toEqual(["MEETING_ACTION_ACCEPTED"]);
    expect(w.db.get(`colleges/${C}/meetings/${id}`)).toMatchObject({ status: "HELD", actionDone: 2 });
    await fails(closeMeeting(w.fs, C, coord, id, ON_DAY), 403);
    await closeMeeting(w.fs, C, hod, id, ON_DAY);
    expect(w.db.get(`colleges/${C}/meetings/${id}`)).toMatchObject({ status: "CLOSED" });
    await fails(addAction(w.fs, C, coord, id, actionBody(), ON_DAY), 409, "BAD_STATE");
  });
});

describe("reading a meeting", () => {
  it("participants, the HOD, Principal, VP and Management can open it; a stranger and another HOD get 404", async () => {
    const id = await held(w.fs);
    for (const who of [coord, f2, f3, hod, principal, vp, mgmt]) expect((await getMeetingDetail(w.fs, C, who, id, ON_DAY)).meeting.id).toBe(id);
    await fails(getMeetingDetail(w.fs, C, stranger, id, ON_DAY), 404);
    await fails(getMeetingDetail(w.fs, C, otherHod, id, ON_DAY), 404);
  });
  it("tells each viewer what they can do right now", async () => {
    const id = await planned(w.fs);
    expect((await getMeetingDetail(w.fs, C, coord, id, ON_DAY)).can).toMatchObject({ writeRecord: true, addAction: true, plan: false, decide: false, close: false });
    expect((await getMeetingDetail(w.fs, C, coord, id, BEFORE)).can.writeRecord).toBe(false);
    expect((await getMeetingDetail(w.fs, C, hod, id, BEFORE)).can).toMatchObject({ plan: true, cancel: true, writeRecord: false });
    expect((await getMeetingDetail(w.fs, C, f2, id, ON_DAY)).can).toMatchObject({ writeRecord: false, addAction: false, plan: false });
    const waiting = await requested(w.fs);
    expect((await getMeetingDetail(w.fs, C, principal, waiting.id, BEFORE)).can.decide).toBe(true);
    expect((await getMeetingDetail(w.fs, C, mgmt, waiting.id, BEFORE)).can.decide).toBe(false);
    const done = await held(w.fs);
    expect((await getMeetingDetail(w.fs, C, hod, done, ON_DAY)).can.close).toBe(true);
    expect((await getMeetingDetail(w.fs, C, f2, done, ON_DAY)).can.close).toBe(false);
    expect((await getMeetingDetail(w.fs, C, coord, done, ON_DAY)).can.close).toBe(false);
  });
  it("lists the actions with per-person buttons", async () => {
    const id = await held(w.fs);
    const a = (await addAction(w.fs, C, coord, id, actionBody(), ON_DAY)).data;
    const mine = await getMeetingDetail(w.fs, C, f2, id, ON_DAY);
    expect(mine.actions[0].can).toEqual({ submit: true, review: false, edit: false, remove: false });
    await submitAction(w.fs, C, f2, a.id, { summary: "x" }, ON_DAY);
    const reviewer = await getMeetingDetail(w.fs, C, coord, id, ON_DAY);
    expect(reviewer.actions[0].can).toEqual({ submit: false, review: true, edit: false, remove: false });
    expect(reviewer.record?.status).toBe("SUBMITTED");
    expect(reviewer.config.sections.map((s) => s.key)).toContain("mom");
  });
});

describe("lists", () => {
  async function seed() {
    const a = await requested(w.fs, { title: "A", date: "2026-12-11" });
    const b = await requested(w.fs, { title: "B", date: "2026-12-13" });
    const c = await requested(w.fs, { title: "C", date: "2026-12-12" });
    await decideMeeting(w.fs, C, principal, c.id, { decision: "ACCEPT" }, BEFORE);
    await planMeeting(w.fs, C, hod, c.id, { coordinatorUid: "f1", participantUids: ["f2"] }, BEFORE);
    return { a, b, c };
  }
  it("inbox shows only requests waiting for Principal / VP, soonest first", async () => {
    await seed();
    expect((await listMeetings(w.fs, C, principal, { scope: "inbox" }, {})).items.map((m) => m.title)).toEqual(["A", "B"]);
    await fails(listMeetings(w.fs, C, hod, { scope: "inbox" }, {}), 403);
    await fails(listMeetings(w.fs, C, mgmt, { scope: "inbox" }, {}), 403);
  });
  it("the HOD sees only their own requests, newest first, filterable by status", async () => {
    await seed();
    await createMeeting(w.fs, C, otherHod, { id: "d-ece", name: "Electronics" }, request({ title: "Theirs" }), BEFORE);
    expect((await listMeetings(w.fs, C, hod, { scope: "mine" }, {})).items.map((m) => m.title)).toEqual(["B", "C", "A"]);
    expect((await listMeetings(w.fs, C, hod, { scope: "mine", status: "PLANNED" }, {})).items.map((m) => m.title)).toEqual(["C"]);
    await fails(listMeetings(w.fs, C, hod, { scope: "mine", status: "BOGUS" }, {}), 400);
    await fails(listMeetings(w.fs, C, coord, { scope: "mine" }, {}), 403);
  });
  it("participants see only meetings they are named on; the coordinator's dashboard lists theirs", async () => {
    await seed();
    expect((await listMeetings(w.fs, C, f2, { scope: "participating" }, {})).items.map((m) => m.title)).toEqual(["C"]);
    expect((await listMeetings(w.fs, C, f3, { scope: "participating" }, {})).items).toHaveLength(0);
    expect((await listMeetings(w.fs, C, coord, { scope: "coordinating" }, {})).items.map((m) => m.title)).toEqual(["C"]);
    expect((await listMeetings(w.fs, C, f2, { scope: "coordinating" }, {})).items).toHaveLength(0);
    await fails(listMeetings(w.fs, C, mgmt, { scope: "participating" }, {}), 403);
  });
  it("college history: Principal, VP and Management only, with a department filter", async () => {
    await seed();
    await createMeeting(w.fs, C, otherHod, { id: "d-ece", name: "Electronics" }, request({ title: "Theirs" }), BEFORE);
    for (const who of [principal, vp, mgmt]) expect((await listMeetings(w.fs, C, who, { scope: "college" }, {})).items).toHaveLength(4);
    expect((await listMeetings(w.fs, C, principal, { scope: "college", departmentId: "d-ece" }, {})).items.map((m) => m.title)).toEqual(["Theirs"]);
    await fails(listMeetings(w.fs, C, hod, { scope: "college" }, {}), 403);
    await fails(listMeetings(w.fs, C, coord, { scope: "college" }, {}), 403);
    await fails(listMeetings(w.fs, C, principal, { scope: "everything" }, {}), 400);
  });
  it("pages with a cursor and stops at the end", async () => {
    await seed();
    const one = await listMeetings(w.fs, C, hod, { scope: "mine" }, { limit: 2 });
    expect(one.items.map((m) => m.title)).toEqual(["B", "C"]);
    expect(one.nextCursor).toBe(one.items[1].id);
    const two = await listMeetings(w.fs, C, hod, { scope: "mine" }, { limit: 2, cursor: one.nextCursor! });
    expect(two.items.map((m) => m.title)).toEqual(["A"]);
    expect(two.nextCursor).toBeNull();
    await fails(listMeetings(w.fs, C, hod, { scope: "mine" }, { cursor: "ghost" }), 400);
  });
  it("my actions: open / submitted / done, by deadline, only mine", async () => {
    const id = await held(w.fs);
    const a1 = (await addAction(w.fs, C, coord, id, actionBody({ title: "Late one", deadline: "2026-12-30" }), ON_DAY)).data;
    const a2 = (await addAction(w.fs, C, coord, id, actionBody({ title: "Soon", deadline: "2026-12-15" }), ON_DAY)).data;
    await addAction(w.fs, C, coord, id, actionBody({ title: "Not mine", assigneeUid: "f3" }), ON_DAY);
    expect((await listMyActions(w.fs, C, "f2", "open", {})).items.map((a) => a.title)).toEqual(["Soon", "Late one"]);
    await submitAction(w.fs, C, f2, a2.id, { summary: "x" }, ON_DAY);
    expect((await listMyActions(w.fs, C, "f2", "open", {})).items.map((a) => a.id)).toEqual([a1.id]);
    expect((await listMyActions(w.fs, C, "f2", "submitted", {})).items.map((a) => a.id)).toEqual([a2.id]);
    await reviewAction(w.fs, C, coord, a2.id, { decision: "ACCEPT", rev: 2 }, ON_DAY);
    expect((await listMyActions(w.fs, C, "f2", "done", {})).items.map((a) => a.id)).toEqual([a2.id]);
    expect((await listMyActions(w.fs, C, "f2", "all", {})).items).toHaveLength(2);
  });
});

describe("configuration + faculty lookup", () => {
  it("defaults until saved; saving needs the current revision and Principal / VP", async () => {
    const def = await loadConfig(w.fs, C);
    expect(def.sections.map((s) => s.key)).toEqual(["mom", "targets", "responsibilities", "deadlines", "remarks"]);
    const body = { types: [{ id: "t1", name: "Review", fields: [{ key: "ref", label: "Circular No", required: true }] }], sections: def.sections, rev: 0 };
    await fails(saveConfig(w.fs, C, hod, body, BEFORE), 403);
    await saveConfig(w.fs, C, principal, body, BEFORE);
    await fails(saveConfig(w.fs, C, vp, body, BEFORE), 409, "STALE");
    expect((await loadConfig(w.fs, C)).rev).toBe(1);
    // the new type's own required field now applies to requests
    await fails(createMeeting(w.fs, C, hod, DEPT, request({ typeId: "t1" }), BEFORE), 400);
    expect((await createMeeting(w.fs, C, hod, DEPT, request({ typeId: "t1", extra: { ref: "C-9" } }), BEFORE)).data.extra).toEqual({ ref: "C-9" });
  });
  it("a college's own record sections drive the minutes", async () => {
    const def = await loadConfig(w.fs, C);
    await saveConfig(w.fs, C, principal, { types: def.types, rev: 0, sections: [...def.sections, { key: "budget", label: "Budget Notes", kind: "LIST", required: true }] }, BEFORE);
    const id = await planned(w.fs);
    await fails(saveRecord(w.fs, C, coord, id, { ...MINUTES, rev: 0, submit: true }, ON_DAY), 400); // Budget Notes is required now
    const ok = await saveRecord(w.fs, C, coord, id, { ...MINUTES, rev: 0, submit: true, sections: { mom: "x", budget: ["Lab fund"] } }, ON_DAY);
    expect(ok.data.record.sections.budget).toEqual(["Lab fund"]);
  });
  it("resolveFaculty returns names and counts the people who don't qualify", async () => {
    expect([...(await resolveFaculty(w.fs, C, ["f1", "f2"], DEPT.name)).entries()]).toEqual([["f1", "Anita"], ["f2", "Bala"]]);
    const err = await fails(resolveFaculty(w.fs, C, ["f1", "f4", "f5"], DEPT.name), 400);
    expect(err.message).toContain("2 selected people");
  });
});
