import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// The finalized Mid question paper is hidden from faculty and HODs until the Exam Cell opens that subject's marks
// entry for the Mid (midMarksOpen/{planId}__{subjectId}); the Exam Cell always sees it, with the answer key.

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore, role: "PANEL_MEMBER", uid: "f1" }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: h.uid, role: h.role }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/faculty/resolveFacultyMemberId", () => ({ resolveFacultyMemberId: async () => "fm1" }));
vi.mock("@/lib/departments/scope", () => ({ getHodDepartmentScope: async () => ({}) }));
vi.mock("@/lib/departments/hodYear", () => ({ hodSeesYear: async () => true }));
vi.mock("@/lib/midTimetable/server", () => ({ loadPlan: async () => ({ id: "plan1", year: 1, courseIds: ["btech"], midNumber: 1 }) }));
vi.mock("@/lib/midBank/server", async (orig) => ({ ...(await orig<typeof import("@/lib/midBank/server")>()), loadSubject: async () => ({ id: "sub1", name: "Maths" }) }));

import { GET } from "./final/route";
import { openDocId } from "@/lib/exams/midMarksEntryServer";

const C = "colleges/c1";
const final = { setNo: 1, questions: [{ no: 1, text: "Q", answer: "B" }], pattern: { parts: [] } };
const get = () => GET(new Request("http://localhost/x?choiceId=ch1"));
const openEntry = (open: boolean) => h.db._set(`${C}/midMarksOpen/${openDocId("plan1", "sub1")}`, { subjectId: "sub1", open }, false);

beforeEach(() => {
  h.role = "PANEL_MEMBER";
  h.db = new FakeFirestore({
    [`${C}/midPaperChoices/ch1`]: { subjectId: "sub1", branch: "CSE", date: "2026-01-10", planId: "plan1", final },
    [`${C}/internalExamMarks/b1`]: { subjectId: "sub1", facultyId: "fm1", department: "CSE" },
  });
});

describe("finalized Mid question paper", () => {
  it("is hidden from the faculty after the exam until marks entry opens, then shown without the answer key", async () => {
    let res = await get();
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("PAPER_NOT_OPEN");
    openEntry(false);
    expect((await get()).status).toBe(403);
    openEntry(true);
    res = await get();
    expect(res.status).toBe(200);
    expect((await res.json()).final.questions[0]).not.toHaveProperty("answer");
  });

  it("is hidden from the HOD too until marks entry opens", async () => {
    h.role = "HOD";
    expect((await get()).status).toBe(403);
    openEntry(true);
    expect((await get()).status).toBe(200);
  });

  it("the Exam Cell sees it any time, with the answer key", async () => {
    h.role = "EXAM_CELL";
    const res = await get();
    expect(res.status).toBe(200);
    expect((await res.json()).final.questions[0].answer).toBe("B");
  });

  it("faculty not entering marks for the subject stay refused even when entry is open", async () => {
    openEntry(true);
    h.db._delete(`${C}/internalExamMarks/b1`);
    expect((await get()).status).toBe(403);
  });
});
