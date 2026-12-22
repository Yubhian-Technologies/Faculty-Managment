import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Every place that stores a person's name goes through the name-case standard (lib/names/personName.ts). A route that
// is listed here and stops using it fails this test; a NEW route that stores a student / faculty / staff / candidate
// name must be added to the list (and use the module), so no college can ever store a mixed-case name.
const WRITERS: string[] = [
  "src/app/api/college/faculty/route.ts",
  "src/app/api/college/faculty/[id]/route.ts",
  "src/app/api/college/faculty/me/route.ts",
  "src/app/api/college/faculty/import/route.ts",
  "src/lib/firestore/personalDetails.ts",
  "src/app/api/college/students/route.ts",
  "src/app/api/college/students/[id]/route.ts",
  "src/app/api/college/students/import-excel/route.ts",
  "src/app/api/college/supporting-staff/route.ts",
  "src/app/api/college/supporting-staff/[id]/route.ts",
  "src/app/api/college/supporting-staff/import/route.ts",
  "src/app/api/college/candidates/route.ts",
  "src/app/api/college/candidates/[id]/route.ts",
  "src/lib/hiring/candidateImport.ts",
  "src/app/api/college/users/[uid]/route.ts",
  "src/app/api/college/users/me/route.ts",
  "src/app/api/college/honorifics/route.ts",
  "src/app/api/college/honorifics/[id]/route.ts",
  "src/lib/honorifics/validate.ts",
];

describe("name-case standard: every name writer uses it", () => {
  it.each(WRITERS)("%s", (file) => {
    expect(readFileSync(file, "utf8")).toContain("@/lib/names/personName");
  });
});
