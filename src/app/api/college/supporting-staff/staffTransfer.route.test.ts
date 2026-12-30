import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// Supporting Staff transfer: the office move (College Office / Principal / VP) and the HOD request that the target HOD accepts.
// In-memory Firestore; mirrors the faculty transfer tests.

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore, uid: "hodA", role: "HOD", heads: ["hodB"] as string[] }));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async (...roles: string[]) => {
    if (!roles.includes(h.role)) throw new Error("UNAUTHORIZED");
    return { collegeId: "c1", uid: h.uid, role: h.role };
  },
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/departments/scope", () => ({
  getHodDepartmentScope: async () => ({ ownDepartmentNames: [h.uid === "hodA" ? "CSE" : "ECE"] }),
  facultyManageableDepartmentNames: (s: { ownDepartmentNames: string[] }) => s.ownDepartmentNames,
}));
vi.mock("@/lib/notify", () => ({ notify: async () => {}, getDepartmentHeadUids: async () => h.heads }));

import { GET as officeGet, POST as officePost } from "./transfer/route";
import { GET as reqGet, POST as reqPost } from "./transfer-requests/route";
import { PATCH as reqPatch } from "./transfer-requests/[id]/route";

const C = "colleges/c1";
const json = async (res: Response) => ({ status: res.status, body: (await res.json()) as Record<string, unknown> });
const office = (body: object) => officePost(new Request("http://x", { method: "POST", body: JSON.stringify(body) })).then(json);
const send = (body: object) => reqPost(new Request("http://x", { method: "POST", body: JSON.stringify(body) })).then(json);
const decide = (id: string, action: string) => reqPatch(new Request("http://x", { method: "PATCH", body: JSON.stringify({ action }) }), { params: Promise.resolve({ id }) }).then(json);
const doc = async (path: string) => (await h.db.doc(`${C}/${path}`).get()).data() as Record<string, unknown>;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  h.uid = "hodA"; h.role = "COLLEGE_OFFICE"; h.heads = ["hodB"];
  h.db = new FakeFirestore({
    [`${C}/departments/d1`]: { name: "CSE" },
    [`${C}/departments/d2`]: { name: "ECE" },
    [`${C}/supportingStaff/s1`]: { legalName: "Lakshmi", department: "CSE", staffGroup: "DEPT", staffCategory: "TECHNICAL", status: "ACTIVE", userUid: "u1", employeeId: "E1", orderRank: 3 },
    [`${C}/supportingStaff/s2`]: { legalName: "Office Clerk", department: "Exam Cell", staffGroup: "COLLEGE", staffCategory: "NON_TECHNICAL", status: "ACTIVE", userUid: "u2" },
    [`${C}/supportingStaff/s3`]: { legalName: "Gone", department: "CSE", staffGroup: "DEPT", status: "RESIGNED" },
    [`${C}/users/u1`]: { name: "Lakshmi", role: "COLLEGE_STAFF", department: "CSE" },
    [`${C}/attendanceRecords/u1_2026-12-01`]: { facultyId: "u1", department: "CSE", status: "PRESENT" },
    [`${C}/attendanceRecords/u1_2026-12-02`]: { facultyId: "u1", department: "Elsewhere", status: "PRESENT" },
    [`${C}/users/office`]: { name: "Office Admin", role: "COLLEGE_OFFICE" },
  });
});

describe("a request left in Processing", () => {
  const seed = (department: string, ageMs: number) => Promise.all([
    h.db.doc(`${C}/supportingStaffTransferRequests/r1`).set({
      staffId: "s1", staffName: "Lakshmi", fromDepartment: "CSE", toDepartment: "ECE", toDepartmentId: "d2", reason: "x",
      status: "PROCESSING", requestedBy: "hodA", decidedAt: new Date(Date.now() - ageMs),
    }),
    h.db.doc(`${C}/supportingStaff/s1`).update({ department }),
  ]);
  const accept = () => { h.uid = "hodB"; h.role = "HOD"; return decide("r1", "accept"); };

  it("stays retryable, not waiting, when a step after the move fails", async () => {
    await seed("CSE", 0);
    await h.db.doc(`${C}/supportingStaffTransferRequests/r1`).update({ status: "PENDING" });
    h.uid = "hodB"; h.role = "HOD";
    const update = vi.spyOn(h.db, "_update");
    const real = update.getMockImplementation() ?? FakeFirestore.prototype._update.bind(h.db);
    let failed = false;
    update.mockImplementation((path, data) => {
      if (!failed && data.status === "ACCEPTED") { failed = true; throw new Error("stopped"); }
      real(path, data);
    });
    expect((await decide("r1", "accept")).status).toBe(500);
    expect((await doc("supportingStaffTransferRequests/r1")).status).toBe("PROCESSING");
    expect((await decide("r1", "accept")).status).toBe(200);
    expect((await doc("supportingStaffTransferRequests/r1")).status).toBe("ACCEPTED");
  });
  it("cannot be accepted again while it may still be running", async () => {
    await seed("CSE", 60_000);
    expect((await accept()).status).toBe(409);
  });
  it("moves the person when the earlier attempt had not", async () => {
    await seed("CSE", 3_600_000);
    expect((await accept()).status).toBe(200);
    expect((await doc("supportingStaff/s1")).department).toBe("ECE");
    expect((await doc("supportingStaffTransferRequests/r1")).status).toBe("ACCEPTED");
  });
  it("finishes, not cancels, when the person had already moved", async () => {
    await seed("ECE", 3_600_000);
    expect((await accept()).status).toBe(200);
    expect((await doc("supportingStaffTransferRequests/r1")).status).toBe("ACCEPTED");
    expect((await doc("attendanceRecords/u1_2026-12-01")).department).toBe("ECE");
  });
});

describe("office transfer (College Office / Principal / VP)", () => {
  it("lists only active Department staff, with the departments", async () => {
    const { status, body } = await officeGet().then(json);
    expect(status).toBe(200);
    expect((body.staff as { id: string }[]).map((s) => s.id)).toEqual(["s1"]);
    expect((body.departments as { name: string }[]).map((d) => d.name)).toEqual(["CSE", "ECE"]);
  });

  it("moves the person, mirrors the login, keeps history and carries their attendance", async () => {
    const res = await office({ staffId: "s1", toDepartmentId: "d2", reason: "Lab shifted", effectiveDate: "2026-12-10" });
    expect(res.status).toBe(200);
    const s = await doc("supportingStaff/s1");
    expect(s.department).toBe("ECE");
    expect(s.orderRank).toBeUndefined();
    const history = s.departmentHistory as { department: string; from: string | null; to: string | null }[];
    expect(history.map((x) => [x.department, x.from, x.to])).toEqual([["CSE", null, "2026-12-10"], ["ECE", "2026-12-10", null]]);
    expect((await doc("users/u1")).department).toBe("ECE");
    const a1 = await doc("attendanceRecords/u1_2026-12-01");
    expect(a1.department).toBe("ECE");
    expect(a1.departmentBeforeTransfer).toBe("CSE");
    expect((await doc("attendanceRecords/u1_2026-12-02")).department).toBe("Elsewhere"); // not filed under the old department: untouched
    expect(Object.keys(res.body)).toContain("effectiveFrom");
  });

  it("dry run reports blockers and changes nothing; a post in the old department blocks the move", async () => {
    await h.db.doc(`${C}/roleSeats/seat1`).set({ holderUid: "u1", isActive: true, label: "Lab In-charge", departmentName: "CSE" });
    const dry = await office({ staffId: "s1", toDepartmentId: "d2", dryRun: true });
    expect(dry.status).toBe(200);
    expect((dry.body.blockers as unknown[]).length).toBe(1);
    const blocked = await office({ staffId: "s1", toDepartmentId: "d2", reason: "x" });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe("TRANSFER_BLOCKED");
    expect((await doc("supportingStaff/s1")).department).toBe("CSE");
  });

  it("refuses an office-unit person, a resigned person, the same department, no reason, a future date and bad ids", async () => {
    expect((await office({ staffId: "s2", toDepartmentId: "d2", reason: "x" })).status).toBe(409);
    expect((await office({ staffId: "s3", toDepartmentId: "d2", reason: "x" })).status).toBe(409);
    expect((await office({ staffId: "s1", toDepartmentId: "d1", reason: "x" })).status).toBe(409);
    expect((await office({ staffId: "s1", toDepartmentId: "d2", reason: "  " })).status).toBe(400);
    expect((await office({ staffId: "s1", toDepartmentId: "d2", reason: "x", effectiveDate: "2999-01-01" })).status).toBe(400);
    expect((await office({ staffId: "s1", toDepartmentId: "d2", reason: "x", effectiveDate: "10/12/2026" })).status).toBe(400);
    expect((await office({ staffId: "nope", toDepartmentId: "d2", reason: "x" })).status).toBe(404);
    expect((await office({ staffId: "s1", toDepartmentId: "nope", reason: "x" })).status).toBe(404);
    expect((await office({ toDepartmentId: "d2" })).status).toBe(400);
    expect((await doc("supportingStaff/s1")).department).toBe("CSE");
  });

  it("is closed to every other role", async () => {
    h.role = "HOD";
    expect((await officeGet().then(json)).status).toBe(401);
    expect((await office({ staffId: "s1", toDepartmentId: "d2", reason: "x" })).status).toBe(401);
    h.role = "PRINCIPAL";
    expect((await officeGet().then(json)).status).toBe(200);
  });
});

describe("HOD transfer request", () => {
  beforeEach(() => { h.role = "HOD"; h.uid = "hodA"; });

  it("changes nothing until the target HOD accepts, then moves the person", async () => {
    const sent = await send({ staffId: "s1", toDepartmentId: "d2", reason: "Need" });
    expect(sent.status).toBe(200);
    expect((await doc("supportingStaff/s1")).department).toBe("CSE");
    expect((await send({ staffId: "s1", toDepartmentId: "d2", reason: "Need" })).status).toBe(409); // one waiting request per person

    const id = sent.body.id as string;
    expect((await decide(id, "accept")).status).toBe(403); // the sending HOD cannot accept
    h.uid = "hodB";
    expect((await decide(id, "accept")).status).toBe(200);
    expect((await doc("supportingStaff/s1")).department).toBe("ECE");
    expect((await doc("users/u1")).department).toBe("ECE");
    expect((await doc(`supportingStaffTransferRequests/${id}`)).status).toBe("ACCEPTED");
    expect((await decide(id, "accept")).status).toBe(409); // already decided
  });

  it("the sender can cancel, the target can reject; neither moves anyone", async () => {
    const a = await send({ staffId: "s1", toDepartmentId: "d2", reason: "Need" });
    h.uid = "hodB";
    expect((await decide(a.body.id as string, "cancel")).status).toBe(403);
    expect((await decide(a.body.id as string, "reject")).status).toBe(200);
    expect((await doc(`supportingStaffTransferRequests/${a.body.id}`)).status).toBe("REJECTED");
    h.uid = "hodA";
    const b = await send({ staffId: "s1", toDepartmentId: "d2", reason: "Again" });
    expect((await decide(b.body.id as string, "cancel")).status).toBe(200);
    expect((await doc("supportingStaff/s1")).department).toBe("CSE");
  });

  it("only offers and accepts Department staff of the HOD's own department", async () => {
    expect((await send({ staffId: "s2", toDepartmentId: "d2", reason: "x" })).status).toBe(404); // an office-unit person
    h.uid = "hodB"; // heads ECE: s1 is in CSE
    expect((await send({ staffId: "s1", toDepartmentId: "d1", reason: "x" })).status).toBe(404);
    h.uid = "hodA";
    const list = await reqGet().then(json);
    expect((list.body.staff as { id: string }[]).map((s) => s.id)).toEqual(["s1"]);
  });

  it("needs a reason, a target with an HOD, and no blocking post", async () => {
    expect((await send({ staffId: "s1", toDepartmentId: "d2", reason: "" })).status).toBe(400);
    h.heads = [];
    expect((await send({ staffId: "s1", toDepartmentId: "d2", reason: "x" })).status).toBe(409);
    h.heads = ["hodB"];
    await h.db.doc(`${C}/roleSeats/seat1`).set({ holderUid: "u1", isActive: true, label: "Lab", departmentName: "CSE" });
    expect((await send({ staffId: "s1", toDepartmentId: "d2", reason: "x" })).status).toBe(409);
  });

  it("an accepted request is cancelled when the person has already moved", async () => {
    const sent = await send({ staffId: "s1", toDepartmentId: "d2", reason: "Need" });
    await h.db.doc(`${C}/supportingStaff/s1`).update({ department: "MECH" });
    h.uid = "hodB";
    const res = await decide(sent.body.id as string, "accept");
    expect(res.status).toBe(409);
    expect((await doc(`supportingStaffTransferRequests/${sent.body.id}`)).status).toBe("CANCELLED");
  });

  it("is closed to the office roles", async () => {
    h.role = "COLLEGE_OFFICE";
    expect((await reqGet().then(json)).status).toBe(401);
  });
});
