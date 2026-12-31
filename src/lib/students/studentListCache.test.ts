import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CacheMode } from "@/test-support/fleetCacheMock";

// On Vercel (simulated): the Office / Principal list and the Graduated view are reused across server instances until a
// student write expires the `students:{college}` tag.

const cache = vi.hoisted((): CacheMode => ({ mode: "json", generation: 0, store: new Map(), gets: [], sets: [], keys: [], tags: [] }));
vi.mock("@/lib/cache/sharedCache", async (original) => (await import("@/test-support/fleetCacheMock")).fleetCacheModule(await original(), cache));

import { fakeStudentsCollection, type FakeStudent } from "@/lib/students/fakeStudentsCollection.testutil";
import { fetchGraduatesPage, fetchStudentsPage, type StudentListQuery } from "@/lib/students/paginatedList";
import { expireSharedTags } from "@/lib/cache/sharedCache";

beforeAll(() => { vi.stubEnv("VERCEL", "1"); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-30T05:00:00Z")); });
afterAll(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

const students: FakeStudent[] = [
  { id: "a", data: { name: "Anu", rollNumber: "A1", year: 2, section: "A", department: "CSE", status: "GRADUATED", graduationCourseName: "B.Tech", graduationBatch: "2022-2026" } },
  { id: "b", data: { name: "Bala", rollNumber: "B1", year: 2, section: "A", department: "CSE", status: "GRADUATED", graduationCourseName: "B.Tech", graduationBatch: "2022-2026" } },
];
const list: StudentListQuery = { page: 1, pageSize: 1, search: "", departments: [], course: "", year: null, studentType: "", status: "", rollFrom: "", rollTo: "", section: "", mentor: "" };

describe("unfiltered list", () => {
  it("is reused for 5 minutes, and read again as soon as a write expires it", async () => {
    const { collection, stats } = fakeStudentsCollection(students);
    const load = () => fetchStudentsPage(collection, list, { collegeId: "p7" });
    const spent = async () => { const before = stats.docsRead; await load(); return stats.docsRead - before; };
    expect(await spent()).toBe(3); // both students + the page
    later(4 * 60_000);
    expect(await spent()).toBe(1); // the page only
    later(2 * 60_000);
    expect(await spent()).toBe(3);
    expireSharedTags(["students:p7"]);
    expect(await spent()).toBe(3);
  });
});

describe("graduated view", () => {
  const q = { page: 1, pageSize: 1, search: "", course: "", batch: "" };

  it("reads every graduate once, then only the page - with the same answer", async () => {
    const { collection, stats } = fakeStudentsCollection(students);
    const first = await fetchGraduatesPage(collection, q, { collegeId: "p8" });
    const before = stats.docsRead;
    const second = await fetchGraduatesPage(collection, q, { collegeId: "p8" });
    expect(stats.docsRead - before).toBe(1);
    expect(second).toEqual(first);
    expect(await fetchGraduatesPage(collection, q)).toEqual(first);
    expect((await fetchGraduatesPage(collection, { ...q, page: 2 }, { collegeId: "p8" })).students.map((s) => s.id)).toEqual(["b"]);
  });

  it("shows a newly graduated student once the write has expired the index", async () => {
    const rows = students.map((s) => ({ id: s.id, data: { ...s.data } }));
    const { collection } = fakeStudentsCollection(rows);
    expect((await fetchGraduatesPage(collection, q, { collegeId: "p8b" })).overallTotal).toBe(2);
    const more = fakeStudentsCollection([...rows, { id: "c", data: { name: "Chitra", rollNumber: "C1", status: "GRADUATED" } }]).collection;
    expireSharedTags(["students:p8b"]);
    expect((await fetchGraduatesPage(more, q, { collegeId: "p8b" })).overallTotal).toBe(3);
  });
});
