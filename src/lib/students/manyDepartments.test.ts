import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { fetchStudentsForExport } from "./paginatedList";

// M12 of the students audit: department filters used to stop at the first 30 names, silently.
describe("more than 30 departments", () => {
  it("lists the students of every one of them", async () => {
    const names = Array.from({ length: 31 }, (_, i) => `D${i}`);
    const db = new FakeFirestore(Object.fromEntries(names.map((department, i) => [`students/s${i}`, { name: `S${i}`, department, year: 1 }])));
    const coll = db.collection("students") as unknown as FirebaseFirestore.CollectionReference;
    const out = await fetchStudentsForExport(coll, { departments: names, courses: [], years: [], statuses: [] } as never);
    expect(out.students).toHaveLength(31);
  });
});
