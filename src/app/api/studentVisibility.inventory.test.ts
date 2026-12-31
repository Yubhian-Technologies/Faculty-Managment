import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DATA_FIELDS } from "@/lib/students/visibility";

// Safety net for Student Data Visibility (lib/students/visibility.ts): every API route that reads student records
// either applies the Principal's choice or is listed here as not needing it. A NEW route that reads students fails
// this test until someone decides which it is.

const API_DIR = path.join(process.cwd(), "src/app/api");

/** The student's own record, to the student. */
const OWN = /^(college\/student\/me|auth\/forgot-password)(\/|$)/;

/** Only for Principal / VP / College Office / Super Admin, who always see everything. */
const SEES_EVERYTHING = [
  "college/incident-reports", "college/whatsapp/missing-numbers", "college/mentoring/college-students",
  "college/mentoring/college-students/[id]", "college/mentoring/college-students/mentors", "college/mentoring/overview",
  "college/students/final-list-sync", "college/students/photos/match", "college/students/photos/upload",
];

/**
 * Sends identity, class, attendance, marks or counts only - or writes without sending a record back. The test below
 * holds these to it: none may name a protected field, apart from the reviewed ones.
 */
const NO_PROTECTED_FIELDS = [
  "college/attendance-percentage-report", "college/class-work-records", "college/class-work-records/register",
  "college/departments", "college/exam-results/analytics", "college/exam-results/batches/[id]",
  "college/exam-seating", "college/exam-seating/[id]/allot", "college/exam-seating/sections",
  "college/faculty-requirement", "college/fees/options", "college/fees/raise", "college/fees/settings",
  "college/library/loans", "college/library/reservations", "college/mentoring/assign", "college/mentoring/assign-by-roll",
  "college/mentoring/mentors", "college/mentoring/my-mentees", "college/mentoring/search", "college/mentoring/students",
  "college/mentoring/students/[id]/notes", "college/mentoring/students/[id]/notes/[noteId]",
  "college/mid-marks-sheets/upload", "college/mid-timetables/[planId]/reschedule", "college/open-elective-attendance",
  "college/programme-attendance", "college/programme-enrollments", "college/section-attendance-report",
  "college/section-day-register", "college/sections/[id]", "college/student-attendance",
  "college/student-attendance-history", "college/student-attendance/office-correction",
  "college/student-attendance/past-import", "college/student-attendance/past-import/joining-dates",
  "college/student-attendance/today-periods", "college/student-mid-marks", "college/student-permissions/student-lookup",
  "college/students/[id]/create-login", "college/students/[id]/documents", "college/students/[id]/profile-view", "college/students/[id]/reset-login-password",
  "college/students/bulk-create-login", "college/students/bulk-move", "college/students/bulk-update/apply",
  "college/students/distribute", "college/students/hosteller-sync", "college/students/import-excel",
  "college/students/lifecycle/register", "college/students/map-roll-numbers/apply", "college/students/profile-search",
  "college/students/promote", "college/students/renumber", "college/students/semester-promotion",
  "college/teaching-assignments", "upload/student-document",
];

/**
 * Name a protected field but send no student's value: a department HOD's own date of birth; imports and the hosteller
 * check (College Office only, or counts); values used only inside (lateral entry, joining date, hosteller filter); the
 * fee settings' list of admission types.
 */
const NAMES_A_FIELD_WITHOUT_SENDING_IT = new Set<string>([
  "college/departments", "college/students/import-excel", "college/students/hosteller-sync", "college/students/distribute",
  "college/exam-results/batches/[id]", "college/fees/options", "college/fees/settings", "college/section-attendance-report",
  "college/student-attendance/past-import/joining-dates",
]);

const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(path.join(dir, e.name)) : e.name === "route.ts" ? [path.join(dir, e.name)] : []);

const readers = walk(API_DIR)
  .map((file) => ({ route: path.relative(API_DIR, path.dirname(file)).replace(/\\/g, "/"), source: fs.readFileSync(file, "utf8") }))
  .filter((r) => /collection\("students"\)|fetch(Section)?Students[A-Za-z]*\(|loadSectionStudents\(/.test(r.source));

const PROTECTED = new RegExp(`\\b(${DATA_FIELDS.flatMap((f) => f.keys).filter((k) => !["state", "district", "caste", "email"].includes(k)).join("|")})\\b`);

describe("Student Data Visibility inventory", () => {
  it("every route that reads students applies the choice or is reviewed", () => {
    const listed = new Set([...SEES_EVERYTHING, ...NO_PROTECTED_FIELDS]);
    const undecided = readers
      .filter((r) => !/students\/visibility/.test(r.source) && !OWN.test(r.route) && !listed.has(r.route))
      .map((r) => r.route);
    expect(undecided).toEqual([]);
  });

  it("routes listed as sending no protected detail name none", () => {
    const naming = readers
      .filter((r) => NO_PROTECTED_FIELDS.includes(r.route) && !NAMES_A_FIELD_WITHOUT_SENDING_IT.has(r.route) && PROTECTED.test(r.source))
      .map((r) => `${r.route}: ${PROTECTED.exec(r.source)![0]}`);
    expect(naming).toEqual([]);
  });
});
