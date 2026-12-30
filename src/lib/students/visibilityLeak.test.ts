import { describe, expect, it } from "vitest";
import { buildRecordProfile } from "@/lib/mentoring/profileRecord";
import { REDACTED_FOR_DEPARTMENT_ROLES } from "@/lib/students/listProjection";
import { buildOwnProfileGroups } from "@/lib/students/ownProfile";
import { DATA_FIELDS, VISIBILITY_COLUMNS, VISIBILITY_VERSION, defaultHidden, hiddenKeysOf, redactStudent, storedHidden } from "./visibility";
import type { StudentRecord } from "@/types";

// Edge cases of Student Data Visibility: with a detail hidden, its VALUE must not come out anywhere.

const everything = hiddenKeysOf(DATA_FIELDS.map((f) => f.id));
/** A student with a marker in every detail that can be hidden. */
const student = Object.fromEntries([...everything].map((k) => [k, `SECRET-${k}`])) as unknown as Partial<StudentRecord>;
const overrides = Object.fromEntries([...everything].flatMap((k) => [[k, `SECRET-o-${k}`], [`hod:${k}`, `SECRET-h-${k}`]]));
const leaks = (value: unknown) => JSON.stringify(value).match(/SECRET-[\w:-]+/g) ?? [];

describe("Student Data Visibility: nothing hidden comes out", () => {
  it("record, profile groups and counselling record with every detail hidden", () => {
    expect(leaks(redactStudent(student, everything))).toEqual([]);
    expect(leaks(buildOwnProfileGroups(student, { includeEmpty: true, exclude: everything }))).toEqual([]);
    const record = buildRecordProfile({ ...student }, overrides, true, everything);
    expect(leaks(record)).toEqual([]);
    expect(record.qualifying).toEqual([]);
  });

  it.each(DATA_FIELDS.map((f) => f.id))("hiding only %s", (id) => {
    const hidden = hiddenKeysOf([id]);
    const out = [redactStudent(student, hidden), buildRecordProfile({ ...student }, {}, false, hidden)];
    const seen = new Set(leaks(out));
    expect([...hidden].filter((k) => seen.has(`SECRET-${k}`))).toEqual([]);
  });

  it("the starting choice hides everything faculty and HOD lists hide today", () => {
    for (const column of ["HOD", "FACULTY"] as const) {
      const hidden = hiddenKeysOf(defaultHidden()[column]);
      expect([...REDACTED_FOR_DEPARTMENT_ROLES].filter((k) => !hidden.has(k))).toEqual([]);
    }
  });

  it("a stored choice with a missing column or an unknown id still reads", () => {
    const read = storedHidden({ hidden: { HOD: ["caste", "gone"] }, version: VISIBILITY_VERSION });
    expect(read.HOD).toEqual(["caste"]);
    for (const c of VISIBILITY_COLUMNS) expect(Array.isArray(read[c.id])).toBe(true);
  });
});
