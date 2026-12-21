import { describe, expect, it } from "vitest";
import { cascadeFacultyDisplayName } from "./cascadeDisplayName";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";

const C = "colleges/c1";

describe("cascadeFacultyDisplayName", () => {
  it("updates assignments, live slots, unpublished drafts, requests, and section incharge names", async () => {
    const fake = new FakeFirestore();
    fake.seed(`${C}/teachingAssignments/ta1`, { facultyId: "f1", facultyName: "Mrs. K. Lakshmi" });
    fake.seed(`${C}/timetableSlots/sl1`, { facultyId: "f1", facultyName: "Mrs. K. Lakshmi" });
    fake.seed(`${C}/timetableDrafts/sec1`, {
      sectionId: "sec1",
      facultyIds: ["f1", "f2"],
      slots: [
        { assignmentId: "ta1", facultyId: "f1", facultyName: "Mrs. K. Lakshmi", day: "MON", periodNumber: 1 },
        { assignmentId: "ta2", facultyId: "f2", facultyName: "Mr. Ravi", day: "MON", periodNumber: 2 },
      ],
    });
    fake.seed(`${C}/facultyAssignmentRequests/req1`, {
      allocatedFacultyId: "f1",
      allocatedFacultyName: "Mrs. K. Lakshmi",
      allocatedFacultyIds: ["f1"],
      allocations: [{ facultyId: "f1", facultyName: "Mrs. K. Lakshmi", teachingAssignmentId: "ta1" }],
    });
    fake.seed(`${C}/sections/sec1`, { facultyInchargeUid: "u1", facultyInchargeName: "Mrs. K. Lakshmi" });

    await cascadeFacultyDisplayName(asFirestore(fake), "c1", "f1", "Dr. K. Lakshmi", ["u1", "f1"]);

    expect(fake.read(`${C}/teachingAssignments/ta1`)?.facultyName).toBe("Dr. K. Lakshmi");
    expect(fake.read(`${C}/timetableSlots/sl1`)?.facultyName).toBe("Dr. K. Lakshmi");
    const draft = fake.read(`${C}/timetableDrafts/sec1`) as { slots: { facultyId: string; facultyName: string }[] };
    expect(draft.slots.find((s) => s.facultyId === "f1")?.facultyName).toBe("Dr. K. Lakshmi");
    expect(draft.slots.find((s) => s.facultyId === "f2")?.facultyName).toBe("Mr. Ravi");
    const req = fake.read(`${C}/facultyAssignmentRequests/req1`) as { allocatedFacultyName: string; allocations: { facultyName: string }[] };
    expect(req.allocatedFacultyName).toBe("Dr. K. Lakshmi");
    expect(req.allocations[0].facultyName).toBe("Dr. K. Lakshmi");
    expect(fake.read(`${C}/sections/sec1`)?.facultyInchargeName).toBe("Dr. K. Lakshmi");
  });
});
