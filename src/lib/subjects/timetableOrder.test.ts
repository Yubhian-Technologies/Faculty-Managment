import { describe, expect, it, vi } from "vitest";
import { inTimetableOrder } from "./curriculumOrder";

vi.mock("@/lib/firestore/inQuery", () => ({ whereIn: () => ({ get: async () => ({ docs: [] }) }) }));

const subjects: Record<string, { type?: string; isNonTeachingLoad?: boolean }> = {
  lab: { type: "PRACTICAL" },
  lib: { type: "THEORY", isNonTeachingLoad: true },
  maths: { type: "THEORY" },
  chem: { type: "THEORY" },
};
const collegeRef = {
  collection: () => ({ doc: (id: string) => id }),
  firestore: { getAll: async (...ids: string[]) => ids.map((id) => ({ id, data: () => subjects[id] })) },
} as unknown as FirebaseFirestore.DocumentReference;

describe("inTimetableOrder", () => {
  it("lists theory, then practical, then co-curricular, by name inside each", async () => {
    const rows = [["lab", "AC-LAB"], ["lib", "BS1"], ["maths", "T04"], ["chem", "T10"]].map(([subjectId, code]) => ({ subjectId, code, name: subjectId }));
    expect((await inTimetableOrder(collegeRef, rows)).map((r) => r.subjectId)).toEqual(["chem", "maths", "lab", "lib"]);
  });
});
