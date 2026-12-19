/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/notify", () => ({ batchNotify: vi.fn(async () => undefined), notify: vi.fn(async () => undefined) }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: vi.fn() }));

const { createBlock, updateBlock, addRooms, allotStudent, appointRep, listBlocks } = await import("./server");
const { upsertHostelAcademicYear, listStudentAcademicYearDates, deleteHostelAcademicYear } = await import("./academicYears");
const { createHostelNotice, listStudentNotices, createHostelRule, updateHostelRule, listStudentRules } = await import("./communications");
const { createRepMeeting, updateRepMeetingDetails, updateRepMeetingMinutes, deleteRepMeeting, listRepMeetings, listStudentRepMeetings } = await import("./meetings");
const { createStudentHostelIssue, listHostelIssues, listRepBlockIssues, updateHostelIssueStatus, listStudentOwnIssues } = await import("./issues");
const { createTempAllocation, listTempAllocations, updateTempAllocation } = await import("./tempAllocations");

const store = new Map<string, Record<string, unknown>>();
let auto = 0;
function docRef(path: string): any {
  return {
    id: path.split("/").pop(), path,
    get: async () => snap(path),
    set: async (d: Record<string, unknown>) => { store.set(path, { ...d }); },
    update: async (d: Record<string, unknown>) => { if (!store.has(path)) throw new Error("NOT_FOUND"); store.set(path, { ...store.get(path), ...d }); },
    delete: async () => { store.delete(path); },
    collection: (n: string) => colRef(`${path}/${n}`),
  };
}
function snap(path: string) {
  const d = store.get(path);
  return { exists: d !== undefined, id: path.split("/").pop(), data: () => (d ? { ...d } : undefined), ref: docRef(path) };
}
function colRef(path: string, filters: [string, string, unknown][] = [], max = Infinity): any {
  const run = () => {
    const docs = [...store.keys()]
      .filter((k) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes("/"))
      .map((k) => snap(k))
      .filter((s) => filters.every(([f, op, v]) => (op === "==" ? s.data()?.[f] === v : v === null ? s.data()?.[f] != null : s.data()?.[f] !== v)))
      .slice(0, max);
    return { docs, size: docs.length, empty: docs.length === 0 };
  };
  return {
    isQuery: true,
    doc: (id?: string) => docRef(`${path}/${id ?? `auto${++auto}`}`),
    where: (f: string, op: string, v: unknown) => colRef(path, [...filters, [f, op, v]], max),
    limit: (n: number) => colRef(path, filters, n),
    get: async () => run(),
  };
}
let txQueue: Promise<void> = Promise.resolve();
const db: any = {
  collection: (n: string) => colRef(n),
  runTransaction: (fn: (tx: any) => Promise<unknown>) => {
    const run = txQueue.then(async () => {
      const writes: (() => void)[] = [];
      const tx = {
        get: async (r: any) => (r.isQuery ? r.get() : snap(r.path)),
        set: (r: any, d: any) => writes.push(() => store.set(r.path, { ...d })),
        update: (r: any, d: any) => writes.push(() => store.set(r.path, { ...store.get(r.path), ...d })),
        delete: (r: any) => writes.push(() => store.delete(r.path)),
      };
      const out = await fn(tx);
      writes.forEach((w) => w());
      return out;
    });
    txQueue = run.then(() => undefined, () => undefined);
    return run;
  },
};

const L = "loc1";
const C1 = "c1";
const admin: any = { role: "ADMINISTRATION", uid: "adm1", name: "Admin" };
const dcw: any = { role: "DEPUTY_CHIEF_WARDEN", uid: "dcw1", name: "DCW" };
const wardenA: any = { role: "WARDEN", uid: "wA", name: "Warden A" };
const wardenB: any = { role: "WARDEN", uid: "wB", name: "Warden B" };

let blockAId: string;
let blockBId: string;

beforeEach(async () => {
  store.clear();
  store.set(`colleges/${C1}`, { locationId: L, name: "College One" });
  store.set(`locations/${L}/locationUsers/${admin.uid}`, { role: "ADMINISTRATION", isActive: true });
  store.set(`locations/${L}/locationUsers/${dcw.uid}`, { role: "DEPUTY_CHIEF_WARDEN", isActive: true });
  store.set(`colleges/${C1}/students/s1`, {
    name: "Ravi", rollNumber: "24A001", hosteller: true, gender: "Male", year: 2, status: "REGULAR", uid: "u1",
  });
  store.set(`colleges/${C1}/students/s2`, {
    name: "Sita", rollNumber: "24A002", hosteller: true, gender: "Female", year: 1, status: "REGULAR", uid: "u2",
  });

  const a = await createBlock(db, L, { name: "Block A", code: "BA", gender: "BOYS", floors: 2, area: "North Campus" }, 1);
  const b = await createBlock(db, L, { name: "Block B", code: "BB", gender: "GIRLS", floors: 2 }, 1);
  blockAId = a.id;
  blockBId = b.id;
  store.set(`locations/${L}/hostelBlocks/${blockAId}`, { ...store.get(`locations/${L}/hostelBlocks/${blockAId}`), wardenUids: ["wA"] });
  store.set(`locations/${L}/hostelBlocks/${blockBId}`, { ...store.get(`locations/${L}/hostelBlocks/${blockBId}`), wardenUids: ["wB"] });
  await addRooms(db, L, blockAId, [{ floor: 1, roomNo: "101", beds: 4, ac: true }], 1);
  await addRooms(db, L, blockBId, [{ floor: 0, roomNo: "G01", beds: 4, ac: false }], 1);
  await allotStudent(db, L, admin, { collegeId: C1, studentId: "s1", roomId: `${blockAId}__101`, bedNo: 1 }, 2);
  await allotStudent(db, L, admin, { collegeId: C1, studentId: "s2", roomId: `${blockBId}__G01`, bedNo: 1 }, 2);
  await appointRep(db, L, admin, { collegeId: C1, studentId: "s1" }, 3);
});

describe("hostel area, academic dates, notices/rules, HR meetings, and student issues", () => {
  it("assigns and updates campus area on blocks", async () => {
    const initial = await listBlocks(db, L);
    expect(initial.find((b) => b.id === blockAId)?.area).toBe("North Campus");
    expect(initial.find((b) => b.id === blockBId)?.area).toBeUndefined();

    await updateBlock(db, L, blockBId, { area: "East Wing" }, 5);
    const updated = await listBlocks(db, L);
    expect(updated.find((b) => b.id === blockBId)?.area).toBe("East Wing");
  });

  it("lets only Administration manage academic year open/closing dates (1st-4th yr & per hostel) and filters them for students", async () => {
    await expect(upsertHostelAcademicYear(db, L, dcw, {
      academicYear: "2026-27", collegeId: C1, studyYear: 2, openDate: "2026-07-01", closingDate: "2027-04-30",
    }, 10)).rejects.toThrow(/Administration/i);

    await expect(upsertHostelAcademicYear(db, L, admin, {
      academicYear: "2026-27", collegeId: C1, studyYear: 5, openDate: "2026-07-01", closingDate: "2027-04-30",
    }, 10)).rejects.toThrow(/1st to 4th/i);

    const y2BlockA = await upsertHostelAcademicYear(db, L, admin, {
      academicYear: "2026-27", collegeId: C1, studyYear: 2, blockIds: [blockAId], openDate: "2026-07-05", closingDate: "2027-05-10",
    }, 11);
    expect(y2BlockA.blockIds).toEqual([blockAId]);
    expect(y2BlockA.blockNames).toEqual(["Block A"]);

    const yAll = await upsertHostelAcademicYear(db, L, admin, {
      academicYear: "2026-27", collegeId: C1, studyYear: 0, openDate: "2026-07-01", closingDate: "2027-04-30",
    }, 12);

    const forYear2InBlockA = await listStudentAcademicYearDates(db, L, C1, 2, blockAId);
    expect(forYear2InBlockA.map((e) => e.id)).toEqual([y2BlockA.id, yAll.id]);

    const forYear2InBlockB = await listStudentAcademicYearDates(db, L, C1, 2, blockBId);
    expect(forYear2InBlockB.map((e) => e.id)).toEqual([yAll.id]);

    const forYear1InBlockB = await listStudentAcademicYearDates(db, L, C1, 1, blockBId);
    expect(forYear1InBlockB.map((e) => e.id)).toEqual([yAll.id]);

    await deleteHostelAcademicYear(db, L, admin, y2BlockA.id);
    expect((await listStudentAcademicYearDates(db, L, C1, 2, blockAId)).map((e) => e.id)).toEqual([yAll.id]);
  });

  it("lets DCW and Wardens post block notices & update separate rules visible to students", async () => {
    await expect(createHostelNotice(db, L, admin, {
      title: "Water cut", message: "No water 2-4 PM", blockIds: [],
    }, 20)).rejects.toThrow();

    await expect(createHostelNotice(db, L, wardenA, {
      title: "Block B update", message: "Test", blockIds: [blockBId],
    }, 20)).rejects.toThrow(/assigned to you/i);

    await createHostelNotice(db, L, dcw, {
      title: "Campus Curfew", message: "Return before 9:00 PM.", blockIds: [], pinned: true,
    }, 21);
    await createHostelNotice(db, L, wardenA, {
      title: "Block A Cleaning", message: "Room check at 5 PM.", blockIds: [blockAId],
    }, 22);

    expect((await listStudentNotices(db, L, blockAId)).map((n) => n.title)).toEqual(["Campus Curfew", "Block A Cleaning"]);
    expect((await listStudentNotices(db, L, blockBId)).map((n) => n.title)).toEqual(["Campus Curfew"]);

    const generalRule = await createHostelRule(db, L, dcw, {
      title: "Silence Hours", description: "10 PM to 6 AM", category: "Discipline", blockId: "", order: 1,
    }, 23);
    await createHostelRule(db, L, wardenA, {
      title: "AC Remote Rule", description: "Switch off AC when outside", category: "Room & Mess", blockId: blockAId, order: 2,
    }, 24);
    await updateHostelRule(db, L, dcw, generalRule.id, { description: "Strict silence 10 PM to 6 AM" }, 25);

    const rulesA = await listStudentRules(db, L, blockAId);
    expect(rulesA.map((r) => `${r.title}:${r.description}`)).toEqual([
      "Silence Hours:Strict silence 10 PM to 6 AM",
      "AC Remote Rule:Switch off AC when outside",
    ]);
    expect((await listStudentRules(db, L, blockBId)).map((r) => r.title)).toEqual(["Silence Hours"]);
  });

  it("enforces time constraints on scheduling/postponing/minutes and shows scheduled + shared meetings to Administration", async () => {
    // 2026-12-20 10:00 IST = 2026-12-20T04:30:00Z
    const beforeMeetingMs = Date.UTC(2026, 11, 20, 4, 30, 0);
    // 2026-12-21 19:30 IST = 2026-12-21T14:00:00Z (after postponed 19:00 IST)
    const afterPostponedMs = Date.UTC(2026, 11, 21, 14, 0, 0);

    await expect(createRepMeeting(db, L, wardenA, {
      title: "Missing Purpose Meet",
      date: "2026-12-20",
      time: "18:00",
      venue: "Block A Hall",
      purpose: "",
      blockId: blockAId,
    }, beforeMeetingMs)).rejects.toThrow(/purpose/i);

    await expect(createRepMeeting(db, L, wardenA, {
      title: "Past Time Meet",
      date: "2026-12-20",
      time: "09:00",
      venue: "Block A Hall",
      purpose: "Old time check",
      blockId: blockAId,
    }, beforeMeetingMs)).rejects.toThrow(/past date or time/i);

    const meeting = await createRepMeeting(db, L, wardenA, {
      title: "Monthly Block A HR Meet",
      date: "2026-12-20",
      time: "18:00",
      venue: "Block A Hall",
      purpose: "Cleanliness & Wi-Fi",
      blockId: blockAId,
    }, beforeMeetingMs);

    expect(meeting.agenda).toBe("Cleanliness & Wi-Fi");
    expect(meeting.invitedReps.map((r) => r.name)).toEqual(["Ravi"]);
    // Administration can see scheduled meetings right away (before sharing notes).
    expect((await listRepMeetings(db, L, admin)).map((m) => m.id)).toEqual([meeting.id]);
    expect((await listStudentRepMeetings(db, L, blockAId, `${C1}__s1`)).length).toBe(1);

    // Cannot record attendance/notes before the scheduled start time.
    await expect(updateRepMeetingMinutes(db, L, wardenA, meeting.id, {
      attendedRepIds: [`${C1}__s1`],
      meetingNotes: "Early attempt",
      shareWithAdmin: false,
    }, beforeMeetingMs)).rejects.toThrow(/after the scheduled meeting time/i);

    // Can postpone to a future date/time before the meeting starts.
    const edited = await updateRepMeetingDetails(db, L, wardenA, meeting.id, {
      title: "Monthly Block A HR Meet",
      date: "2026-12-21",
      time: "19:00",
      venue: "Block A Seminar Hall",
      purpose: "Cleanliness, Wi-Fi & Mess feedback",
      blockId: blockAId,
    }, beforeMeetingMs);
    expect(edited.venue).toBe("Block A Seminar Hall");
    expect(edited.time).toBe("19:00");

    // After the scheduled meeting time passes: cannot postpone/edit details or delete.
    await expect(updateRepMeetingDetails(db, L, wardenA, meeting.id, {
      title: "Too Late Edit",
      date: "2026-12-22",
      time: "19:00",
      venue: "Block A Hall",
      purpose: "Late reschedule",
      blockId: blockAId,
    }, afterPostponedMs)).rejects.toThrow(/already passed/i);
    await expect(deleteRepMeeting(db, L, wardenA, meeting.id, afterPostponedMs)).rejects.toThrow(/already passed|cannot be deleted/i);

    // Record attendance & share with Administration after the meeting starts.
    const shared = await updateRepMeetingMinutes(db, L, wardenA, meeting.id, {
      attendedRepIds: [`${C1}__s1`],
      meetingNotes: "Discussed Wi-Fi router upgrade.",
      shareWithAdmin: true,
    }, afterPostponedMs);

    expect(shared.sharedWithAdmin).toBe(true);
    expect(shared.invitedReps[0].attended).toBe(true);
    expect((await listRepMeetings(db, L, admin)).map((m) => m.meetingNotes)).toEqual(["Discussed Wi-Fi router upgrade."]);

    // Once shared, attendance/notes cannot be altered.
    await expect(updateRepMeetingMinutes(db, L, wardenA, meeting.id, {
      attendedRepIds: [],
      meetingNotes: "Changed after sharing",
      shareWithAdmin: true,
    }, afterPostponedMs)).rejects.toThrow(/already been shared/i);

    // Upcoming meeting can still be cancelled/deleted before it starts.
    const extraMeet = await createRepMeeting(db, L, dcw, {
      title: "Temporary DCW Meet",
      date: "2026-12-22",
      time: "17:00",
      venue: "Main Lawn",
      purpose: "Test meeting",
      blockId: blockAId,
    }, beforeMeetingMs);
    await deleteRepMeeting(db, L, dcw, extraMeet.id, beforeMeetingMs);
    expect((await listRepMeetings(db, L, dcw)).map((m) => m.id)).toEqual([meeting.id]);
  });

  it("lets hostel students report issues and Wardens/DCW mark them pending or completed", async () => {
    const issue = await createStudentHostelIssue(db, L, C1, {
      id: "s1", uid: "u1", name: "Ravi", rollNumber: "24A001", hosteller: true,
    }, {
      category: "Electrical", title: "Fan regulator broken", description: "Speed stuck on 1",
    }, 40);

    expect(issue.status).toBe("PENDING");
    expect(issue.blockName).toBe("Block A");
    expect(issue.roomNo).toBe("101");

    // Warden B cannot view or update Block A's issue.
    expect((await listHostelIssues(db, L, wardenB)).length).toBe(0);
    await expect(updateHostelIssueStatus(db, L, wardenB, issue.id, { status: "COMPLETED" }, 41)).rejects.toThrow();

    // DCW and Warden A can see it; Warden A marks it COMPLETED.
    expect((await listHostelIssues(db, L, dcw)).length).toBe(1);
    const completed = await updateHostelIssueStatus(db, L, wardenA, issue.id, {
      status: "COMPLETED", resolutionNote: "Replaced regulator",
    }, 45);
    expect(completed.status).toBe("COMPLETED");
    expect(completed.resolutionNote).toBe("Replaced regulator");
    expect((await listStudentOwnIssues(db, L, C1, "s1"))[0].status).toBe("COMPLETED");

    // Only an HR can report a block-wide common-area issue.
    await expect(createStudentHostelIssue(db, L, C1, {
      id: "s2", uid: "u2", name: "Sita", rollNumber: "24A002", hosteller: true,
    }, {
      issueScope: "BLOCK", locationDetail: "Ground Corridor", category: "Cleaning", title: "Corridor wet", description: "Needs mopping",
    }, 46)).rejects.toThrow(/Representative/i);

    const hrIssue = await createStudentHostelIssue(db, L, C1, {
      id: "s1", uid: "u1", name: "Ravi", rollNumber: "24A001", hosteller: true,
    }, {
      issueScope: "BLOCK", locationDetail: "Floor 1 Corridor", category: "Electrical", title: "Corridor tube light off", description: "Light flickering",
    }, 47);
    expect(hrIssue.issueScope).toBe("BLOCK");
    expect(hrIssue.locationDetail).toBe("Floor 1 Corridor");
    expect(hrIssue.reportedByRole).toBe("HR");
    expect((await listRepBlockIssues(db, L, blockAId)).map((i) => i.id)).toEqual([hrIssue.id]);
  });

  it("lets DCW allocate transit rooms & temporary allocations with fees, scopes Wardens to assigned hostel blocks, and prevents overlaps", async () => {
    await expect(createTempAllocation(db, L, admin, {
      allocationType: "TRANSIT",
      roomSource: "GUEST_ROOM",
      roomNo: "Guest 1",
      occupantName: "Ramesh",
      mobile: "9876543210",
      studentName: "Ravi",
      purpose: "Campus Visit",
      checkInDate: "2026-12-20",
      checkInTime: "10:00",
      checkOutDate: "2026-12-20",
      checkOutTime: "12:00",
      feeAmount: 200,
      feeStatus: "PAID",
    }, 50)).rejects.toThrow(/Deputy Chief Warden/i);

    // Bed 1 in Block A Room 101 is occupied by Ravi -> rejected; whole room with resident -> rejected.
    await expect(createTempAllocation(db, L, dcw, {
      allocationType: "TRANSIT",
      roomSource: "HOSTEL_ROOM",
      blockId: blockAId,
      roomId: `${blockAId}__101`,
      bedNo: 1,
      occupantName: "Ramesh Kumar",
      relationship: "Father",
      mobile: "9876543210",
      studentName: "Ravi",
      studentRegdNo: "24A001",
      purpose: "Campus Visit",
      checkInDate: "2026-12-20",
      checkInTime: "10:00",
      checkOutDate: "2026-12-20",
      checkOutTime: "12:00",
      feeAmount: 200,
      feeStatus: "PAID",
    }, 51)).rejects.toThrow(/occupied by Ravi/i);

    // Allocate vacant Bed 2 in Block A Room 101 for Parent Transit (2 hours).
    const transit = await createTempAllocation(db, L, dcw, {
      allocationType: "TRANSIT",
      roomSource: "HOSTEL_ROOM",
      blockId: blockAId,
      roomId: `${blockAId}__101`,
      bedNo: 2,
      occupantName: "Ramesh Kumar",
      relationship: "Father",
      mobile: "9876543210",
      studentName: "Ravi",
      studentRegdNo: "24A001",
      purpose: "Campus Visit",
      checkInDate: "2026-12-20",
      checkInTime: "10:00",
      checkOutDate: "2026-12-20",
      checkOutTime: "12:00",
      feeAmount: 250,
      feeStatus: "PAID",
      paymentMode: "Cash",
    }, 52);

    expect(transit.roomNo).toBe("101");
    expect(transit.blockName).toBe("Block A");
    expect(transit.feeAmount).toBe(250);

    // Overlapping slot on Bed 2 -> 409 conflict.
    await expect(createTempAllocation(db, L, dcw, {
      allocationType: "TRANSIT",
      roomSource: "HOSTEL_ROOM",
      blockId: blockAId,
      roomId: `${blockAId}__101`,
      bedNo: 2,
      occupantName: "Suresh",
      mobile: "9988776655",
      studentName: "Ravi",
      purpose: "Fee work",
      checkInDate: "2026-12-20",
      checkInTime: "11:00",
      checkOutDate: "2026-12-20",
      checkOutTime: "13:00",
      feeAmount: 200,
      feeStatus: "PAID",
    }, 53)).rejects.toThrow(/already allocated/i);

    // Allocate a Dedicated Guest Room for Temporary Student return stay (Interview).
    const tempStay = await createTempAllocation(db, L, dcw, {
      allocationType: "TEMPORARY",
      roomSource: "GUEST_ROOM",
      roomNo: "Guest Room G1",
      occupantName: "Kiran (Alumni)",
      studentRegdNo: "21A045",
      mobile: "9123456780",
      purpose: "Placement Interview",
      checkInDate: "2026-12-20",
      checkInTime: "09:00",
      checkOutDate: "2026-12-22",
      checkOutTime: "18:00",
      feeAmount: 600,
      feeStatus: "PENDING",
    }, 54);

    // DCW and Administration see both; Warden A sees only Block A hostel room; Warden B sees none.
    expect((await listTempAllocations(db, L, dcw)).length).toBe(2);
    expect((await listTempAllocations(db, L, admin)).length).toBe(2);
    expect((await listTempAllocations(db, L, wardenA)).map((a) => a.id)).toEqual([transit.id]);
    expect((await listTempAllocations(db, L, wardenB)).length).toBe(0);

    // Mark fee paid and complete checkout.
    const checkedOut = await updateTempAllocation(db, L, dcw, tempStay.id, {
      status: "COMPLETED",
      feeStatus: "PAID",
      paymentMode: "UPI",
    }, 60);
    expect(checkedOut.status).toBe("COMPLETED");
    expect(checkedOut.feeStatus).toBe("PAID");
    expect(checkedOut.actualCheckOutMs).toBe(60);
  });
});
