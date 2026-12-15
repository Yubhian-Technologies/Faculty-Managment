import { beforeEach, describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { getActiveSubstitutionsForDates, invalidateSubstitutionCache } from "./periodCoverage";

const DATE = "2026-12-14";
const sub = (sectionId: string, slotId: string) => ({ date: DATE, day: "MON", periodNumber: 1, sectionId, sectionName: sectionId, subjectId: "sub1", subjectName: "Maths", timetableSlotId: slotId, substituteFacultyId: "F9", substituteFacultyName: "Cover" });
const seed = () => new FakeFirestore({
  "colleges/c1/staffAdjustments/a1": { status: "ACTIVE", subjectUid: "u1", subjectName: "Away One", periodSubstitutions: [sub("secA", "slotA")] },
  "colleges/c1/staffAdjustments/a2": { status: "ACTIVE", subjectUid: "u2", subjectName: "Away Two", periodSubstitutions: [sub("secB", "slotB")] },
  "colleges/c1/timetableSlots/slotA": { sectionId: "secA", day: "MON", periodNumber: 1, subjectId: "sub1" },
  "colleges/c1/timetableSlots/slotB": { sectionId: "secB", day: "MON", periodNumber: 1, subjectId: "sub1" },
});
const asDb = (f: FakeFirestore) => f as unknown as Parameters<typeof getActiveSubstitutionsForDates>[0];

describe("getActiveSubstitutionsForDates with sectionIds", () => {
  beforeEach(() => invalidateSubstitutionCache());

  it("without sectionIds every section's substitution comes back, as before", async () => {
    const subs = await getActiveSubstitutionsForDates(asDb(seed()), "c1", [DATE]);
    expect(subs.map((s) => s.timetableSlotId).sort()).toEqual(["slotA", "slotB"]);
  });

  it("with sectionIds only that section's substitution comes back, and fewer slot documents are read", async () => {
    const all = seed();
    await getActiveSubstitutionsForDates(asDb(all), "c1", [DATE]);
    invalidateSubstitutionCache();
    const one = seed();
    const subs = await getActiveSubstitutionsForDates(asDb(one), "c1", [DATE], { sectionIds: ["secA"] });
    expect(subs.map((s) => s.timetableSlotId)).toEqual(["slotA"]);
    expect(one.reads).toBeLessThan(all.reads);
  });

  it("a section with no substitution reads no slots at all", async () => {
    const db = seed();
    const subs = await getActiveSubstitutionsForDates(asDb(db), "c1", [DATE], { sectionIds: ["secZ"] });
    expect(subs).toEqual([]);
  });
});
