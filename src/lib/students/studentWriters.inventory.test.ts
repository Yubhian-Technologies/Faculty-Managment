import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// The Office / Principal student list and the Graduated view reuse cached rows (lib/students/paginatedList.ts). A write
// that changes who is listed or their order - name, Regd. No, email, year, section, department, core department, course,
// status, entry type, counsellor, or adding / removing a student - must expire the cache. Every file that writes a student
// document is listed here, so a new one has to say which kind it is.

// Directly, or through StudentPostWrite (lib/records/postWrite.ts), which clears them after the write.
const CLEARS = /invalidateSection(Count|Roster)Cache|\.listsChanged\(/;

/** Writes only fields the lists do not filter or order by, or is a helper whose callers clear (and are checked here). */
const NO_CLEAR_NEEDED: Record<string, string> = {
  "app/api/college/section-lab-batches/route.ts": "writes the section, not students",
  "app/api/college/mentoring/parent-details/[id]/route.ts": "parent and guardian fields",
  "app/api/college/student-attendance/past-import/joining-dates/route.ts": "dateOfJoining",
  "app/api/college/students/hosteller-sync/route.ts": "hosteller",
  "app/api/college/students/photos/upload/route.ts": "profile photo",
  "lib/students/hostellerListServer.ts": "hosteller",
  "lib/students/sectionOfStudent.ts": "class representative memory",
  "lib/students/provisionLogin.ts": "login fields; its roll / name helper is called by routes that clear",
};

const root = join(process.cwd(), "src");
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? walk(p) : /\.ts$/.test(p) && !/\.(test|testutil)\./.test(p) ? [p] : [];
});
const WRITES = /(studentRef|studentDoc\.ref|snap\.ref|collection\("students"\)\.doc\([^)]*\))\.(update|set)\(|\.(update|set)\(\s*(studentRef|collegeRef\.collection\("students"\))/;

describe("student writers", () => {
  const writers = [...walk(join(root, "app/api")), ...walk(join(root, "lib"))]
    .map((p) => ({ file: p.slice(root.length + 1).replace(/\\/g, "/"), text: readFileSync(p, "utf8") }))
    .filter((f) => WRITES.test(f.text) && /students/.test(f.text));

  it("each either expires the cached lists or is listed as not needing to", () => {
    const unclassified = writers.filter((f) => !CLEARS.test(f.text) && !(f.file in NO_CLEAR_NEEDED)).map((f) => f.file);
    expect(unclassified).toEqual([]);
  });

  it("includes the two that were missing", () => {
    for (const file of ["app/api/college/student/me/profile/route.ts", "app/api/college/course-catalog/[id]/route.ts"]) {
      expect(readFileSync(join(root, file), "utf8")).toMatch(CLEARS);
    }
  });
});
