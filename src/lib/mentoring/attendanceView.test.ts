import { describe, expect, it } from "vitest";
import { dayGroups, monthFigures, permissionsWithin, subjectFigures, sumFigures, type PeriodRow } from "./attendanceView";
import { permissionRows, studentPeriods } from "./attendanceDetail";
import type { PermissionRequest } from "@/lib/studentPermissions/types";
import type { StudentAttendanceSession } from "@/types";

const period = (date: string, subjectId: string, mark: PeriodRow["mark"], n = 1): PeriodRow => ({ date, periodNumber: n, subjectId, mark, permission: mark === "ON_DUTY" });
const periods = [period("2026-08-31", "m", "ABSENT"), period("2026-09-01", "m", "PRESENT"), period("2026-09-01", "p", "ON_DUTY", 2)];

describe("counselee attendance report figures", () => {
  it("adds permission and absent counts per subject, keeping brought-forward totals", () => {
    const rows = subjectFigures([{ subjectId: "m", held: 12, attended: 9 }, { subjectId: "p", held: 1, attended: 1 }], periods, false);
    expect(rows.map((r) => [r.held, r.attended, r.absent, r.permission])).toEqual([[12, 9, 3, 0], [1, 1, 0, 1]]);
    expect(sumFigures(rows)).toMatchObject({ held: 13, attended: 10, absent: 3, permission: 1, percent: 76.9 });
  });

  it("works from the periods alone once a date filter is on", () => {
    const rows = subjectFigures([{ subjectId: "m", held: 12, attended: 9 }, { subjectId: "x", held: 4, attended: 4 }], periods.slice(1), true);
    expect(rows).toMatchObject([{ subjectId: "m", held: 1, attended: 1, percent: 100 }]);
  });

  it("groups by day (newest first) and by month (with days missed entirely)", () => {
    expect(dayGroups(periods).map((d) => d.date)).toEqual(["2026-09-01", "2026-08-31"]);
    expect(monthFigures(periods)).toMatchObject([{ month: "2026-08", daysAbsent: 1, percent: 0 }, { month: "2026-09", daysAbsent: 0, percent: 100 }]);
  });

  it("counts a Present verified from a permission as a permission, from the joining date", () => {
    const session = (date: string, entry: object) => ({ date, periodNumber: 1, subjectId: "m", entries: [{ studentId: "s", ...entry }] }) as unknown as StudentAttendanceSession;
    const rows = studentPeriods([session("2026-08-01", { status: "ABSENT" }), session("2026-09-01", { status: "PRESENT", previousStatus: "ABSENT" }), session("2026-09-02", { status: "PRESENT" })], "s", "2026-08-15");
    expect(rows.map((r) => [r.mark, r.permission])).toEqual([["PRESENT", true], ["PRESENT", false]]);
  });

  it("lists only permissions that counted, cut to the period", () => {
    const req = (id: string, status: string, extra: object = {}) => ({ id, status, history: [{ action: "APPROVE", actorName: "HOD" }], payload: { title: id, categoryLabel: "NSS", periods: "ALL", coverageDates: ["2026-09-01", "2026-09-05"], ...extra } }) as unknown as PermissionRequest;
    const rows = permissionRows([
      req("ok", "APPROVED"), req("kept", "REVOKED", { revokedFrom: { date: "2026-09-02", pastAttendance: "KEEP" } }),
      req("removed", "REVOKED", { revokedFrom: { date: "2026-09-09", pastAttendance: "REMOVE" } }), req("noproof", "APPROVED", { afterProof: { status: "REJECTED" } }),
    ], "2026-08-01", "2026-12-31");
    expect(rows.map((r) => [r.id, r.dates.length])).toEqual([["ok", 2], ["kept", 1]]);
    expect(permissionsWithin(rows, "2026-09-03", "")).toMatchObject([{ id: "ok", dates: ["2026-09-05"] }]);
  });
});
