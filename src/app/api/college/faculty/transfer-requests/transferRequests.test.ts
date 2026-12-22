import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore, uid: "hodA" }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: h.uid, role: "HOD" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/departments/scope", () => ({
  getHodDepartmentScope: async () => ({ ownDepartmentNames: [h.uid === "hodA" ? "CSE" : "ECE"] }),
  facultyManageableDepartmentNames: (s: { ownDepartmentNames: string[] }) => s.ownDepartmentNames,
}));
vi.mock("@/lib/notify", () => ({ notify: async () => {}, getDepartmentHeadUids: async () => ["hodB"] }));
vi.mock("@/lib/mentoring/access", () => ({ loadHodStudentScope: async () => ({ canAssign: async () => true }) }));
vi.mock("@/lib/mentoring/assignMentor", () => ({ announceMentorChange: async () => {} }));
vi.mock("@/lib/counselling/server", () => ({ syncForStudents: async () => {} }));
vi.mock("@/lib/research/rerouteOwnerRecords", () => ({ rerouteOwnerRecords: async () => 0 }));

import { GET, POST } from "./route";
import { PATCH } from "./[id]/route";

const C = "colleges/c1";
const json = async (res: Response) => ({ status: res.status, body: (await res.json()) as Record<string, never> });
const send = (handover: object) => POST(new Request("http://x", { method: "POST", body: JSON.stringify({ facultyId: "f1", toDepartmentId: "d2", reason: "Need", handover }) })).then(json);
const decide = (id: string, action: string) => PATCH(new Request("http://x", { method: "PATCH", body: JSON.stringify({ action }) }), { params: Promise.resolve({ id }) }).then(json);
const doc = async (path: string) => (await h.db.doc(`${C}/${path}`).get()).data() as Record<string, unknown>;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  h.uid = "hodA";
  h.db = new FakeFirestore({
    [`${C}/departments/d1`]: { name: "CSE" },
    [`${C}/departments/d2`]: { name: "ECE" },
    [`${C}/facultyMembers/f1`]: { legalName: "Asha", department: "CSE", departmentId: "d1", status: "ACTIVE", userUid: "u1" },
    [`${C}/facultyMembers/f2`]: { legalName: "Ravi", department: "CSE", status: "ACTIVE", userUid: "u2" },
    [`${C}/teachingAssignments/a1`]: { facultyId: "f1", facultyName: "Asha", sectionId: "s1", subjectId: "m1", subjectName: "Maths", department: "CSE" },
    [`${C}/teachingAssignments/a2`]: { facultyId: "f1", facultyName: "Asha", sectionId: "s1", subjectId: "m2", subjectName: "Physics", department: "CSE" },
    [`${C}/timetableSlots/t1`]: { assignmentId: "a1", facultyId: "f1", sectionId: "s1", day: "MON", periodNumber: 1 },
    [`${C}/students/st1`]: { mentorUid: "u1", department: "CSE", year: 2, section: "A", status: "REGULAR" },
  });
});

describe("HOD faculty transfer request", () => {
  it("changes nothing until the target HOD accepts, then moves the person and only the chosen work", async () => {
    const sent = await send({ assignments: { a1: "f2" }, counselees: { "CSE|2|A": "f2" } });
    expect(sent.status).toBe(200);
    expect((await doc("facultyMembers/f1")).department).toBe("CSE");
    expect((await doc("teachingAssignments/a1")).facultyId).toBe("f1");
    // One waiting request per person.
    expect((await send({})).status).toBe(409);

    const id = (sent.body as unknown as { id: string }).id;
    expect((await decide(id, "accept")).status).toBe(403);
    h.uid = "hodB";
    expect((await decide(id, "accept")).status).toBe(200);

    expect((await doc("facultyMembers/f1")).department).toBe("ECE");
    expect((await doc("teachingAssignments/a1")).facultyId).toBe("f2");
    expect((await doc("timetableSlots/t1")).facultyId).toBe("f2");
    expect((await doc("teachingAssignments/a2")).facultyId).toBe("f1");
    expect((await doc("students/st1")).mentorUid).toBe("u2");
    expect((await doc(`facultyTransferRequests/${id}`)).status).toBe("ACCEPTED");
    expect((await decide(id, "accept")).status).toBe(409);
  });

  it("refuses work given to someone outside the department", async () => {
    expect((await send({ assignments: { a1: "nobody" } })).status).toBe(400);
  });

  it("lists what can be handed over", async () => {
    const res = await json(await GET(new Request("http://x?facultyId=f1")));
    const body = res.body as unknown as { assignments: { id: string }[]; counselees: { id: string }[]; colleagues: { id: string }[] };
    expect(body.assignments.map((a) => a.id)).toEqual(["a1", "a2"]);
    expect(body.counselees.map((c) => c.id)).toEqual(["CSE|2|A"]);
    expect(body.colleagues.map((c) => c.id)).toEqual(["f2"]);
  });
});
