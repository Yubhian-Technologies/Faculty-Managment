import { describe, expect, it } from "vitest";
import { indexSessions, isPermissionEntry, permissionsBySubject } from "./counting";

describe("permission periods", () => {
  it("counts On Duty and a Present given from a verified permission, not an ordinary mark or a locked cover", () => {
    expect(isPermissionEntry({ status: "ON_DUTY" })).toBe(true);
    expect(isPermissionEntry({ status: "PRESENT", previousStatus: "ABSENT" })).toBe(true);
    expect(isPermissionEntry({ status: "PRESENT" })).toBe(false);
    expect(isPermissionEntry({ status: "PRESENT", previousStatus: "ABSENT", locked: "UNIT" })).toBe(false);
    expect(isPermissionEntry({ status: "ABSENT" })).toBe(false);
  });
  it("adds them per subject, from the joining date", () => {
    const session = (subjectId: string, date: string, status: string) => ({ subjectId, date, entries: [{ studentId: "s1", status }] });
    const indexed = indexSessions([session("a", "2026-09-01", "ON_DUTY"), session("a", "2026-09-10", "ON_DUTY"), session("b", "2026-09-10", "PRESENT")]);
    expect([...permissionsBySubject(indexed, "s1", "2026-09-05")]).toEqual([["a", 1]]);
  });
});
