import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { fetchStudentsForExport } from "./paginatedList";

// Export Students (College Office, Principal / VP): course / department / year and Status filters, server side.
const C = "colleges/c1";
const fake = () => new FakeFirestore({
  [`${C}/students/a`]: { name: "Anu", rollNumber: "26A1", course: "Bachelor of Technology", department: "CSE", year: 1, section: "CSE-A" },
  [`${C}/students/b`]: { name: "Bala", rollNumber: "26A2", course: "Bachelor of Technology", department: "CSE", year: 1, section: "CSE-A", status: "DETAINED" },
  [`${C}/students/c`]: { name: "Chitra", rollNumber: "25A1", course: "Bachelor of Technology", department: "ECE", year: 2, section: "ECE-A", status: "REGULAR" },
  [`${C}/students/d`]: { name: "Devi", rollNumber: "M1", course: "Master of Business Administration", department: "MBA", year: 1, section: "MBA-A", status: "DISCONTINUED" },
});
const run = async (q: Partial<Parameters<typeof fetchStudentsForExport>[1]>) => {
  const coll = (fake() as unknown as FirebaseFirestore.Firestore).collection(`${C}/students`);
  const r = await fetchStudentsForExport(coll, { search: "", departments: [], courses: [], years: [], ...q });
  return r.students.map((s) => s.name).sort();
};

describe("student export filters", () => {
  it("no filter = everyone", async () => {
    expect(await run({})).toEqual(["Anu", "Bala", "Chitra", "Devi"]);
  });
  it("Status: a student with none counts as Regular; several statuses at once", async () => {
    expect(await run({ statuses: ["REGULAR"] })).toEqual(["Anu", "Chitra"]);
    expect(await run({ statuses: ["DETAINED", "DISCONTINUED"] })).toEqual(["Bala", "Devi"]);
  });
  it("combines course, department, year and status", async () => {
    expect(await run({ courses: ["Bachelor of Technology"], departments: ["CSE"], years: [1], statuses: ["REGULAR"] })).toEqual(["Anu"]);
  });
});
