import { describe, expect, it } from "vitest";
import type { StudentAttendanceEntry } from "@/types";
import { applyOnDutyToEntries, isPresentFromCover, mergeMarkUpdates, releaseEntry, type OnDutyDay } from "./onDuty";

// A verified proof-after-event permission turns "On Duty" into "Present" through a "present:" cover. That Present is
// the permission's, not the faculty member's: it keeps the mark the student held before, and nobody can overwrite it.

const PRESENT_COVER: OnDutyDay = { byStudent: { s1: { "present:permission:r1": "ALL" } } };
const entry = (e: Partial<StudentAttendanceEntry>): StudentAttendanceEntry => ({ studentId: "s1", rollNumber: "S1", name: "x", status: null, ...e } as StudentAttendanceEntry);

describe("ON_DUTY -> PRESENT (a verified permission)", () => {
  it("keeps the mark the student held before the permission", () => {
    const [out] = applyOnDutyToEntries([entry({ status: "ON_DUTY", previousStatus: "ABSENT" })], PRESENT_COVER, 1);
    expect(out).toMatchObject({ status: "PRESENT", previousStatus: "ABSENT" });
  });

  it("keeps 'never marked' too, so a later removal puts it back to unmarked / absent", () => {
    const [out] = applyOnDutyToEntries([entry({ status: "ON_DUTY", previousStatus: null })], PRESENT_COVER, 1);
    expect(out).toMatchObject({ status: "PRESENT", previousStatus: null });
  });

  it("restores the original mark when the cover is released afterwards", () => {
    const [present] = applyOnDutyToEntries([entry({ status: "ON_DUTY", previousStatus: "ABSENT" })], PRESENT_COVER, 1);
    expect(releaseEntry(present, true)).toMatchObject({ status: "ABSENT" });
  });

  it("an entry already Present is stamped as covered, and goes back to Present on release", () => {
    const [out] = applyOnDutyToEntries([entry({ status: "PRESENT" })], PRESENT_COVER, 1);
    expect(out).toMatchObject({ status: "PRESENT", previousStatus: "PRESENT" });
    expect(releaseEntry(out, true)).toMatchObject({ status: "PRESENT" });
  });

  it("is idempotent", () => {
    const once = applyOnDutyToEntries([entry({ status: "ON_DUTY", previousStatus: "ABSENT" })], PRESENT_COVER, 1);
    expect(applyOnDutyToEntries(once, PRESENT_COVER, 1)).toEqual(once);
  });
});

describe("the Present a permission made is locked", () => {
  const covered = entry({ status: "PRESENT", previousStatus: "ABSENT" });

  it("is recognised", () => {
    expect(isPresentFromCover(covered)).toBe(true);
    expect(isPresentFromCover(entry({ status: "PRESENT" }))).toBe(false); // an ordinary Present
    expect(isPresentFromCover(entry({ status: "PRESENT", previousStatus: "ABSENT", locked: "GATE_PASS" }))).toBe(false);
    expect(isPresentFromCover(entry({ status: "ABSENT", previousStatus: "PRESENT" }))).toBe(false);
  });

  it("cannot be changed or cleared by a faculty save or an Office correction", () => {
    expect(mergeMarkUpdates([covered], new Map([["s1", "ABSENT" as const]]))[0]).toBe(covered);
    expect(mergeMarkUpdates([covered], new Map([["s1", null]]))[0]).toBe(covered);
  });

  it("does not stop an ordinary Present from being changed", () => {
    const plain = entry({ status: "PRESENT" });
    expect(mergeMarkUpdates([plain], new Map([["s1", "ABSENT" as const]]))[0]).toMatchObject({ status: "ABSENT" });
  });
});
