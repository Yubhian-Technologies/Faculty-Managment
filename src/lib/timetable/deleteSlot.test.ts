import { describe, expect, it } from "vitest";
import { deleteTimetableSlotAtomically } from "./deleteSlot";
import { toStored } from "@/lib/college/semesterDates";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";

const C = "colleges/c1";
const TODAY = new Date("2026-11-10T05:00:00Z"); // 2026-11-10 IST

describe("deleteTimetableSlotAtomically", () => {
  it("deletes primary + sibling elective slots atomically in one go", async () => {
    const fake = new FakeFirestore();
    fake.seed(`${C}/timetableSlots/el_s1`, { sectionId: "s1", courseId: "co1", year: 2, assignmentId: "a1", periodNumber: 4 });
    fake.seed(`${C}/timetableSlots/el_s2`, { sectionId: "s2", courseId: "co1", year: 2, assignmentId: "a2", periodNumber: 4 });

    const out = await deleteTimetableSlotAtomically(asFirestore(fake), "c1", "el_s1", ["el_s2"], "hod1", TODAY);
    expect(out).toMatchObject({ ok: true, deletedSectionIds: ["s1", "s2"] });
    expect(fake.list(`${C}/timetableSlots`)).toHaveLength(0);
  });

  it("blocks deleting a slot that belongs to an ended semester", async () => {
    const fake = new FakeFirestore();
    fake.seed(`${C}/courseYearTimings/co1_year2`, {
      courseId: "co1",
      year: 2,
      semesters: toStored([{ semester: 1, academicYear: "2026-27", start: "2026-06-01", classWorkStart: "2026-06-01", classWorkEnd: "2026-10-15", end: "2026-10-31" }]),
    });
    fake.seed(`${C}/timetableSlots/s1`, { sectionId: "sec1", courseId: "co1", year: 2, semester: 1, academicYear: "2026-27", assignmentId: "a1", periodNumber: 1 });

    const out = await deleteTimetableSlotAtomically(asFirestore(fake), "c1", "s1", [], "hod1", TODAY);
    expect(out).toMatchObject({ ok: false, status: 409 });
    expect(fake.list(`${C}/timetableSlots`)).toHaveLength(1);
  });

  it("blocks deleting a slot referenced by an active upcoming leave substitution", async () => {
    const fake = new FakeFirestore();
    fake.seed(`${C}/timetableSlots/slotP2`, { sectionId: "sec1", courseId: "co1", year: 2, assignmentId: "a1", periodNumber: 2, facultyId: "f1" });
    fake.seed(`${C}/leaveRequests/lv1`, {
      status: "APPROVED",
      toDate: new Date("2026-11-12T18:30:00Z"),
      periodSubstitutions: [{ date: "2026-11-12", timetableSlotId: "slotP2", substituteFacultyId: "f2", periodNumber: 2 }],
    });

    const out = await deleteTimetableSlotAtomically(asFirestore(fake), "c1", "slotP2", [], "hod1", TODAY);
    expect(out).toMatchObject({ ok: false, status: 409 });
    expect(out.ok ? "" : out.error).toMatch(/leave substitution/i);
    expect(fake.list(`${C}/timetableSlots`)).toHaveLength(1);
  });
});
