import { describe, expect, it } from "vitest";
import { fetchStudentsByIds, fetchStudentsPage } from "./paginatedList";

// A stand-in for the students collection that counts the documents read.
function fakeCollection(rows: Record<string, unknown>[]) {
  let reads = 0;
  const doc = (i: number) => ({ id: `s${i}`, exists: true, data: () => rows[i] });
  const coll = {
    get: async () => { reads += rows.length; return { docs: rows.map((_, i) => doc(i)) }; },
    doc: (id: string) => ({ id }),
    firestore: {
      getAll: async (...refs: { id: string }[]) => {
        reads += refs.length;
        return refs.map(({ id }) => (rows[Number(id.slice(1))] ? doc(Number(id.slice(1))) : { id, exists: false }));
      },
    },
  };
  return { coll: coll as unknown as FirebaseFirestore.CollectionReference, reads: () => reads };
}

const rows = Array.from({ length: 95 }, (_, i) => ({ name: `Student ${i}`, rollNumber: `R${String(95 - i).padStart(3, "0")}`, year: 1, section: "A" }));
const query = { pageSize: 20, search: "", departments: [], course: "", year: null, studentType: "" };

describe("turning a page by ids", () => {
  it("shows the same students as a full load of that page, reading only those", async () => {
    const full = fakeCollection(rows);
    const first = await fetchStudentsPage(full.coll, { ...query, page: 1 });
    const second = await fetchStudentsPage(full.coll, { ...query, page: 2 });
    expect(first.orderedIds).toHaveLength(95);
    expect(full.reads()).toBe(190);

    const byId = fakeCollection(rows);
    const page = await fetchStudentsByIds(byId.coll, first.orderedIds.slice(20, 40));
    expect(page.map((s) => s.id)).toEqual(second.students.map((s) => s.id));
    expect(byId.reads()).toBe(20);
  });

  it("leaves out a student deleted since the list was loaded", async () => {
    const { coll } = fakeCollection(rows);
    expect((await fetchStudentsByIds(coll, ["s1", "s999", "s2"])).map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(await fetchStudentsByIds(coll, [])).toEqual([]);
  });
});
