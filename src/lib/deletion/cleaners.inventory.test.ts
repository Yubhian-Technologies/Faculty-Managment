import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ERASE, KEEP, NOT_YET_ERASED } from "./cleaners";

// A collection used in a file that handles student ids must be classified: erased, kept, not yet erased (lib/deletion/
// cleaners.ts), or listed here as holding nothing about one student. A new one fails until it is.
const NOT_ABOUT_A_STUDENT = new Set<string>([
  "books", "ceaPlans", "cellCoordinators", "cellEventForms", "colleges", "courseCatalog",
  "courseYearTimings", "courses", "departments", "examNotifications", "examResultRules", "facultyMembers",
  "feeBankAccounts", "feeHeads", "feeSettings", "feeStructures", "feedbackForms", "feedbackResponses",
  "locationUsers", "locations", "midExamPlans", "midPaperChoices", "midTimetables", "openElectiveGroups",
  "paymentSettings", "programmeClasses", "roleSeats", "sectionKeys", "settings", "sportsEvents",
  "subjectSemesterAssignments", "subjects", "supportingStaff", "systemSettings", "teachingAssignments", "timetableSlots",
]);

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) files(full, out);
    else if (/\.ts$/.test(name) && !/\.(test|testutil)\.ts$/.test(name)) out.push(full);
  }
  return out;
}

const SRC = join(__dirname, "..", "..");
const found = new Set<string>();
for (const file of [...files(join(SRC, "app", "api")), ...files(join(SRC, "lib"))]) {
  const src = readFileSync(file, "utf8");
  if (!/studentId|studentUid|studentDocId/.test(src)) continue;
  for (const m of src.matchAll(/(?:collection(?:Group)?\(|COLLECTION = )"([A-Za-z_]+)"/g)) found.add(m[1]);
}

describe("every collection near a student id is classified", () => {
  it("has no unclassified collection", () => {
    const known = new Set<string>([...ERASE, ...KEEP, ...NOT_YET_ERASED, ...NOT_ABOUT_A_STUDENT]);
    expect([...found].filter((c) => !known.has(c)).sort()).toEqual([]);
  });
});
