import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every place that WRITES `timetableSlots` must clear the shared faculty slot
 * list (`expireFacultySlots`, lib/timetable/facultySlots.ts), or a faculty
 * member's own timetable would lag behind the change for up to its cache life.
 *
 * This test lists every non-test source file that names the collection and
 * makes each one declare itself: a WRITER (must call `expireFacultySlots`), a
 * file that hands its writes to a helper that does, or READ ONLY. A new file
 * naming `timetableSlots` fails here until it is classified - if it writes,
 * add the expire call first.
 */

const ROOT = join(__dirname, "..", "..", "..");
const SRC = join(ROOT, "src");

/** Writes timetableSlots itself and calls expireFacultySlots after the write. */
const WRITERS = [
  "src/app/api/college/timetable/reset/route.ts",
  "src/app/api/college/timetable/unpin/route.ts",
  "src/lib/counselling/server.ts",
  "src/lib/crt/server.ts",
  "src/lib/departments/migrateManagedBranchSubjects.ts",
  "src/lib/faculty/cascadeDisplayName.ts", // facultyName cascade
  "src/lib/timetable/deleteSlot.ts",
  "src/lib/programmes/server.ts", // Honors / Minor sync
  "src/lib/sections/sectionDeletion.ts",
  "src/lib/sections/sectionRelocate.ts", // section move
  "src/lib/subjects/rename.ts",
  "src/lib/teaching/createAssignment.ts",
  "src/lib/teaching/deleteAssignment.ts",
  "src/lib/teaching/replaceFaculty.ts",
  "src/lib/timetable/facultySlots.ts", // the list itself
  "src/lib/timetable/pinSlot.ts",
  "src/lib/timetable/publishDraft.ts",
];

/** Names the collection but its slot writes go through a helper in WRITERS. */
const DELEGATES: Record<string, string> = {
  "src/app/api/college/timetable/publish/route.ts": "publishSectionDraft",
  "src/app/api/college/timetable-slots/route.ts": "pinSlotWithChecks",
  "src/app/api/college/timetable-slots/[id]/route.ts": "deleteTimetableSlotAtomically",
  "src/lib/openElectives/joinBatch.ts": "pinSlotsBatchWithChecks", // a late joiner's section gets the batch's periods
};

/** Reads timetableSlots (or only mentions it); never writes a slot. */
const READ_ONLY = [
  "src/app/(dashboard)/principal/timetable/page.tsx",
  "src/app/api/college/after-college-periods/route.ts", // only checks a period has no classes before removing it
  "src/app/api/college/class-work-records/route.ts",
  "src/app/api/college/faculty-assignment-requests/[id]/route.ts", // reallocation goes through replaceFaculty
  "src/app/api/college/faculty-leisure/route.ts",
  "src/app/api/college/faculty-schedule/route.ts",
  "src/app/api/college/section-lab-batches/route.ts",
  "src/app/api/college/semester-changeover/dates/route.ts",
  "src/app/api/college/student-attendance/past-import/route.ts",
  "src/app/api/college/student-attendance/route.ts",
  "src/app/api/college/student/me/today/route.ts",
  "src/app/api/college/teaching-assignments/route.ts", // creates through createAssignment
  "src/app/api/college/teaching-now/route.ts",
  "src/app/api/college/timetable/draft/route.ts", // writes drafts, not slots
  "src/components/academics/SectionTimetable.tsx",
  "src/lib/attendance/notPostedSweep.ts",
  "src/lib/college/semesterArchive.ts",
  "src/lib/departments/refFields.ts",
  "src/lib/departments/yearDependents.ts",
  "src/lib/examFees/timetableSubjects.ts",
  "src/lib/invigilation/server.ts",
  "src/lib/labs/labSchedule.ts",
  "src/lib/labs/labStore.ts", // the lab rename's classroom rewrite is in labService, which expires the list
  "src/lib/leave/longLeaveReplacement.ts", // reads the slots for the clash check; moving a subject goes through replaceFaculty
  "src/lib/leave/periodCoverage.ts",
  "src/lib/people/blockers.ts", // Permanent Deletion: in-use probe only
  "src/lib/leave/substituteTeaching.ts",
  "src/lib/studentAttendance/heldDenominator.ts",
  "src/lib/studentAttendance/labClash.ts",
  "src/lib/studentAttendance/lateMarkServer.ts",
  "src/lib/faculty/transferRequests.ts",
  "src/lib/timetable/slotScope.ts",
  "src/lib/students/classChangesServer.ts",
  "src/lib/students/sectionLabsServer.ts",
  "src/lib/students/sectionWeekStore.ts", // reads the slots into its own copy (readModels), never writes a slot
  "src/app/api/leave/applications/[id]/report/route.ts",
  "src/lib/studentAttendance/notMarkedReport.ts",
  "src/lib/studentAttendance/subjectRegisterServer.ts",
  "src/lib/subjects/hodSubjectImpact.ts", // counts only
  "src/lib/subjects/hoursCascade.ts",
  "src/lib/subjects/services/SubjectMasterService.ts", // in-use probe only
  "src/lib/teaching/requestAllocations.ts",
  "src/lib/timetable/crtReplace.ts",
  "src/lib/timetable/currentPeriod.ts",
  "src/lib/timetable/draftAccess.ts",
  "src/lib/timetable/loadContext.ts",
  "src/lib/timetable/slotQueries.ts",
  "src/types/teaching.ts",
];

const NAMES_COLLECTION = /["'`]timetableSlots["'`]|TIMETABLE_SLOTS/;

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "test-support" || name === "__fixtures__") continue;
      sourceFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) {
      out.push(full);
    }
  }
  return out;
}

const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

describe("timetableSlots writers clear the shared faculty slot list", () => {
  const found = sourceFiles(SRC)
    .filter((f) => NAMES_COLLECTION.test(readFileSync(f, "utf8")))
    .map((f) => relative(ROOT, f).split("\\").join("/"))
    .sort();

  it("every file naming timetableSlots is classified", () => {
    const known = new Set([...WRITERS, ...Object.keys(DELEGATES), ...READ_ONLY]);
    const unclassified = found.filter((f) => !known.has(f));
    expect(unclassified, "classify these (a writer must call expireFacultySlots)").toEqual([]);
  });

  it("the lists name no file that has gone or no longer names the collection", () => {
    const present = new Set(found);
    const stale = [...WRITERS, ...Object.keys(DELEGATES), ...READ_ONLY].filter((f) => !present.has(f));
    expect(stale).toEqual([]);
  });

  it("each writer calls expireFacultySlots", () => {
    const missing = WRITERS.filter((f) => !/expireFacultySlots\s*\(/.test(read(f)));
    expect(missing).toEqual([]);
  });

  it("each delegate calls its expiring helper", () => {
    for (const [file, helper] of Object.entries(DELEGATES)) {
      expect(read(file), file).toMatch(new RegExp(`\\b${helper}\\s*\\(`));
    }
  });

  it("read-only files do not write a slot document", () => {
    // A direct write on a timetableSlots reference in the same statement.
    const directWrite =
      /collection\(\s*["'`]timetableSlots["'`]\s*\)\s*\.doc\([^)]*\)\s*\.(set|update|delete|create)\(|collection\(\s*["'`]timetableSlots["'`]\s*\)\s*\.add\(/;
    const writing = READ_ONLY.filter((f) => directWrite.test(read(f)));
    expect(writing).toEqual([]);
  });
});
