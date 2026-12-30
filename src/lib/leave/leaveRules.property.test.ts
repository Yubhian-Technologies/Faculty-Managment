// Edge cases by property: fast-check generates the dates, halves, holidays and orders; each test states what must
// always hold. A failure prints the smallest input that breaks it and a seed to replay it.
import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { CL_MAX_DAYS, casualLeaveJoinError, type JoinableLeave } from "./applicationRules";
import { allowedStagesForRole, resolveApproverStages, ROUTABLE_REQUESTER_ROLES, type LeaveApprovalRouting } from "./approvalRouting";
import { commitPatch, releaseApprovalPatch, releasePendingPatch } from "./balanceEngine";
import { countWorkingDays, dateKey } from "./dayCounter";
import { isExpiredPending } from "./expiry";
import { leavePartOn, type LeaveSpan } from "./leaveDayParts";
import { findLeaveClash, spansClash } from "./overlap";
import { shortenLeave } from "./partialCancel";

const RUNS = { numRuns: 500 };
const DAY = 86_400_000;
// Days around a year end and a leap day.
const BASE = Date.parse("2027-12-20T00:00:00Z");
const iso = (n: number) => new Date(BASE + n * DAY).toISOString().slice(0, 10);
const local = (s: string) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const dayNo = fc.integer({ min: 0, max: 90 });
const holidaysArb = fc.array(dayNo, { maxLength: 8 }).map((ns) => new Set(ns.map((n) => dateKey(local(iso(n))))));

/** A leave as the apply form can produce it: a half day, or a range with optional half ends. */
const spanArb = (maxLen = 12) => fc.record({
  start: dayNo, len: fc.integer({ min: 0, max: maxLen }), half: fc.boolean(), session: fc.constantFrom("FN" as const, "AN" as const),
  first: fc.boolean(), last: fc.boolean(),
}).map(({ start, len, half, session, first, last }): LeaveSpan => (half
  ? { fromDate: iso(start), toDate: iso(start), isHalfDay: true, halfDaySession: session }
  : { fromDate: iso(start), toDate: iso(start + len), ...(len && first ? { firstDayHalf: "AN" as const } : {}), ...(len && last ? { lastDayHalf: "FN" as const } : {}) }));

const count = (s: LeaveSpan, holidays: Set<string>) => countWorkingDays(
  local(s.fromDate as string), local(s.toDate as string), holidays, !!s.isHalfDay, undefined, { firstDayHalf: s.firstDayHalf, lastDayHalf: s.lastDayHalf },
);
const eachDay = (s: LeaveSpan) => {
  const out: string[] = [];
  for (let t = Date.parse(`${s.fromDate}T00:00:00Z`); t <= Date.parse(`${s.toDate}T00:00:00Z`); t += DAY) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};

describe("day counting", () => {
  it("charges exactly the half days that leavePartOn says the person is away on working days", () => {
    fc.assert(fc.property(spanArb(40), holidaysArb, (s, holidays) => {
      fc.pre(!s.isHalfDay);
      const away = eachDay(s).reduce((n, d) => {
        const off = local(d).getDay() === 0 || holidays.has(dateKey(local(d)));
        return off ? n : n + (leavePartOn(s, d) === "FULL" ? 1 : 0.5);
      }, 0);
      expect(count(s, holidays)).toBe(away);
    }), RUNS);
  });

  it("splitting a range in two never changes the total", () => {
    fc.assert(fc.property(dayNo, fc.integer({ min: 1, max: 40 }), fc.integer({ min: 0, max: 39 }), holidaysArb, (start, len, cut, holidays) => {
      fc.pre(cut < len);
      const n = (a: number, b: number) => countWorkingDays(local(iso(a)), local(iso(b)), holidays);
      expect(n(start, start + cut) + n(start + cut + 1, start + len)).toBe(n(start, start + len));
    }), RUNS);
  });
});

describe("overlap", () => {
  it("is the same whichever request is looked at first, and a request clashes with itself", () => {
    fc.assert(fc.property(spanArb(), spanArb(), (a, b) => {
      expect(spansClash(a, b)).toBe(spansClash(b, a));
      expect(spansClash(a, a)).toBe(true);
    }), RUNS);
  });

  it("a cancelled, rejected, revoked or expired leave never blocks a new one", () => {
    fc.assert(fc.property(spanArb(), fc.constantFrom("CANCELLED", "REJECTED", "REVOKED", "EXPIRED"), (s, status) => {
      expect(findLeaveClash([{ ...s, status }], s, iso(0))).toBeNull();
    }), RUNS);
  });
});

describe("expiry", () => {
  it("a waiting leave never expires on or before its first day, and stays expired afterwards", () => {
    fc.assert(fc.property(dayNo, dayNo, fc.integer({ min: 0, max: 10 }), (from, today, later) => {
      const r = { status: "PENDING_HOD" as const, fromDate: iso(from) as never };
      if (today <= from) expect(isExpiredPending(r, iso(today))).toBe(false);
      if (isExpiredPending(r, iso(today))) expect(isExpiredPending(r, iso(today + later))).toBe(true);
    }), RUNS);
  });
});

describe("cancelling a leave already under way", () => {
  it("keeps + returns exactly the days that were charged, never a negative number", () => {
    fc.assert(fc.property(spanArb(20), holidaysArb, fc.integer({ min: 0, max: 20 }), fc.integer({ min: 0, max: 20 }), (s, holidays, takenAfter, lopHalves) => {
      const totalDays = count(s, holidays);
      fc.pre(totalDays > 0);
      const lopDays = Math.min(totalDays, lopHalves / 2);
      const days = eachDay(s);
      const out = shortenLeave({ ...s, totalDays, lopDays }, days[Math.min(takenAfter, days.length - 1)], holidays);
      if (out === "ALL" || out === "NONE") return;
      expect(out.totalDays).toBeGreaterThan(0);
      expect(out.totalDays).toBeLessThan(totalDays);
      expect(out.releaseDays).toBeGreaterThanOrEqual(0);
      expect(out.lopDays).toBeGreaterThanOrEqual(0);
      expect(out.totalDays - out.lopDays + out.releaseDays).toBe(totalDays - lopDays);
    }), RUNS);
  });
});

describe("Casual Leave joined across several requests", () => {
  it(`however they are applied for, never makes more than ${CL_MAX_DAYS} days in a row, or joins other leave`, () => {
    const isDayOff = (d: string) => local(d).getDay() === 0;
    const applyArb = fc.record({ start: fc.integer({ min: 0, max: 20 }), len: fc.integer({ min: 0, max: 3 }), code: fc.constantFrom("CL" as const, "CL" as const, "SL" as const) });
    fc.assert(fc.property(fc.array(applyArb, { minLength: 2, maxLength: 8 }), (applications) => {
      const accepted: JoinableLeave[] = [];
      for (const a of applications) {
        const s = { fromDate: iso(a.start), toDate: iso(a.start + a.len) };
        const totalDays = countWorkingDays(local(s.fromDate), local(s.toDate), new Set());
        const next: JoinableLeave = { ...s, totalDays, leaveTypeCode: a.code, status: "APPROVED" };
        if (totalDays <= 0 || (a.code === "CL" && totalDays > CL_MAX_DAYS) || findLeaveClash(accepted, next, iso(0))) continue;
        if (!casualLeaveJoinError(next, accepted, isDayOff, iso(0))) accepted.push(next);
      }
      // Walk the calendar: each unbroken stretch of leave (days off don't break it) holds one kind, and at most the CL limit.
      let run = 0, kind: string | null = null;
      for (let n = 0; n <= 25; n++) {
        const d = iso(n);
        const on = accepted.find((l) => leavePartOn(l, d));
        if (!on) { if (!isDayOff(d)) { run = 0; kind = null; } continue; }
        if (isDayOff(d)) continue;
        if (kind && kind !== on.leaveTypeCode) expect([kind, on.leaveTypeCode]).not.toContain("CL");
        kind = on.leaveTypeCode!;
        run = kind === "CL" ? run + 1 : 0;
        expect(run).toBeLessThanOrEqual(CL_MAX_DAYS);
      }
    }), { numRuns: 2000 });
  });
});

describe("who a request goes to", () => {
  const stage = fc.constantFrom("HOD" as const, "PRINCIPAL" as const, "VICE_PRINCIPAL" as const, "MANAGEMENT" as const);
  const routingArb = fc.dictionary(fc.constantFrom(...ROUTABLE_REQUESTER_ROLES), fc.oneof(stage, fc.array(stage, { maxLength: 4 }))) as fc.Arbitrary<LeaveApprovalRouting>;

  it("whatever a college saved: at least one approver, never one the role may not use, never an HOD without a department", () => {
    fc.assert(fc.property(routingArb, fc.constantFrom(...ROUTABLE_REQUESTER_ROLES), fc.boolean(), (routing, role, hasDepartment) => {
      const stages = resolveApproverStages(routing, role, hasDepartment);
      expect(stages.length).toBeGreaterThan(0);
      for (const s of stages) expect([...allowedStagesForRole(role), ...(hasDepartment ? [] : ["PRINCIPAL"])]).toContain(s);
      if (!hasDepartment) expect(stages).not.toContain("HOD");
    }), RUNS);
  });
});

describe("balance counters", () => {
  it("never go below zero, and approving then cancelling returns to where it was", () => {
    const half = fc.integer({ min: 0, max: 60 }).map((n) => n / 2);
    fc.assert(fc.property(half, half, half, (used, pending, days) => {
      const after = commitPatch({ used, pending }, days);
      expect(releaseApprovalPatch(after, days).used).toBe(used);
      expect(releasePendingPatch({ pending }, days).pending).toBeGreaterThanOrEqual(0);
      expect(releaseApprovalPatch({ used }, days).used).toBeGreaterThanOrEqual(0);
    }), RUNS);
  });
});
