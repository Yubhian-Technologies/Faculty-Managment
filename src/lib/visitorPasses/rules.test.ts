import { describe, expect, it } from "vitest";
import {
  applicantRoleOf, cleanSettings, cleanVisitor, cleanWindow, codeFromBytes, CODE_RE, DEFAULT_SETTINGS, formatPassNumber,
  nextStatus, normalizeMobile, publicState, readScanned, scanVerdict, windowState, VisitorPassError,
} from "./rules";

const pass = (over: Partial<Parameters<typeof scanVerdict>[0]> = {}) => ({
  status: "APPROVED" as const, movement: "NONE" as const, validFrom: "2026-12-10", validTo: "2026-12-10", fromTime: "10:00", toTime: "12:00", ...over,
});

describe("settings", () => {
  it("defaults: faculty -> HOD, HOD / office -> Principal, VP / Principal -> no approval", () => {
    expect(cleanSettings({})).toEqual(DEFAULT_SETTINGS);
  });
  it("refuses a stage an applicant can't be sent to (an HOD to HOD, a Principal to anyone)", () => {
    expect(() => cleanSettings({ routing: { HOD: "HOD" } })).toThrow(VisitorPassError);
    expect(() => cleanSettings({ routing: { PRINCIPAL: "VICE_PRINCIPAL" } })).toThrow(VisitorPassError);
    expect(cleanSettings({ routing: { PANEL_MEMBER: "NONE" } }).routing.PANEL_MEMBER).toBe("NONE");
  });
  it("gates are trimmed, de-duplicated and required; max days 1-7", () => {
    expect(cleanSettings({ gates: [" Main Gate ", "Main Gate", "", "Back Gate"] }).gates).toEqual(["Main Gate", "Back Gate"]);
    expect(() => cleanSettings({ gates: [] })).toThrow();
    expect(() => cleanSettings({ maxDays: 8 })).toThrow();
  });
});

describe("applicant role", () => {
  it("goes by the highest role held; College Admin = Principal, Department Office = HOD", () => {
    expect(applicantRoleOf(["PANEL_MEMBER", "HOD"])).toBe("HOD");
    expect(applicantRoleOf(["COLLEGE_ADMIN"])).toBe("PRINCIPAL");
    expect(applicantRoleOf(["DEPARTMENT_OFFICE"])).toBe("HOD");
    expect(applicantRoleOf(["COLLEGE_OFFICE", "PANEL_MEMBER"])).toBe("COLLEGE_OFFICE");
    expect(applicantRoleOf(["EXAM_CELL"])).toBeNull();
  });
});

describe("visitor and window", () => {
  it("mobile: +91 / 0 / spaces dropped, must start 6-9", () => {
    expect(normalizeMobile("+91 98765 43210")).toBe("9876543210");
    expect(normalizeMobile("09876543210")).toBe("9876543210");
    expect(normalizeMobile("5876543210")).toBeNull();
  });
  it("visitor details are checked; people default 1; vehicle upper-case", () => {
    expect(cleanVisitor({ name: "  Ravi  Kumar ", mobile: "9876543210", purpose: "Meeting", vehicle: "ap 37 ab 1234" }))
      .toEqual({ name: "Ravi Kumar", mobile: "9876543210", purpose: "Meeting", people: 1, vehicle: "AP 37 AB 1234", about: null, comingVia: "WALK" });
    // The new form: accompanying visitors, about, coming via; a vehicle number only for an own 2- / 4-wheeler.
    expect(cleanVisitor({ name: "Ravi", mobile: "9876543210", purpose: "Meeting", about: " Parent ", comingVia: "TWO_WHEELER", vehicle: "ap39x1", accompanying: 2 }))
      .toMatchObject({ people: 3, about: "Parent", comingVia: "TWO_WHEELER", vehicle: "AP39X1" });
    expect(cleanVisitor({ name: "Ravi", mobile: "9876543210", purpose: "Meeting", comingVia: "BUS", vehicle: "AP39X1", accompanying: 0 }))
      .toMatchObject({ people: 1, vehicle: null });
    expect(() => cleanVisitor({ name: "Ravi", mobile: "9876543210", purpose: "Meeting", comingVia: "PLANE" })).toThrow();
    expect(() => cleanVisitor({ name: "Ravi", mobile: "9876543210", purpose: "Meeting", accompanying: 50 })).toThrow();
    expect(() => cleanVisitor({ name: "R", mobile: "9876543210", purpose: "Meeting" })).toThrow();
    expect(() => cleanVisitor({ name: "Ravi", mobile: "9876543210", purpose: "x" })).toThrow();
    expect(() => cleanVisitor({ name: "Ravi", mobile: "9876543210", purpose: "Meeting", people: 0 })).toThrow();
  });
  it("window: not in the past, at most maxDays, to after from", () => {
    const ok = { validFrom: "2026-12-10", fromTime: "09:00", toTime: "17:00" };
    expect(cleanWindow(ok, 1, "2026-12-09")).toEqual({ ...ok, validTo: "2026-12-10" });
    expect(() => cleanWindow(ok, 1, "2026-12-11")).toThrow(/past/);
    expect(() => cleanWindow({ ...ok, validTo: "2026-12-11" }, 1, "2026-12-09")).toThrow(/one day/);
    expect(cleanWindow({ ...ok, validTo: "2026-12-11" }, 2, "2026-12-09").validTo).toBe("2026-12-11");
    expect(() => cleanWindow({ ...ok, toTime: "08:00" }, 1, "2026-12-09")).toThrow(/after/);
  });
});

describe("time window", () => {
  it("opens 30 minutes before the from time, closes at the to time", () => {
    expect(windowState(pass(), "2026-12-10", "09:29")).toBe("NOT_YET");
    expect(windowState(pass(), "2026-12-10", "09:30")).toBe("OPEN");
    expect(windowState(pass(), "2026-12-10", "12:00")).toBe("OPEN");
    expect(windowState(pass(), "2026-12-10", "12:01")).toBe("EXPIRED");
    expect(windowState(pass(), "2026-12-11", "10:00")).toBe("EXPIRED");
    expect(windowState(pass(), "2026-12-09", "10:00")).toBe("NOT_YET");
  });
  it("a multi-day pass is open each day in its hours (after hours on a middle day = not yet)", () => {
    const p = pass({ validTo: "2026-12-12" });
    expect(windowState(p, "2026-12-11", "11:00")).toBe("OPEN");
    expect(windowState(p, "2026-12-11", "18:00")).toBe("NOT_YET");
    expect(windowState(p, "2026-12-12", "18:00")).toBe("EXPIRED");
  });
});

describe("approval", () => {
  it("pending -> approved / rejected; cancel only before entering; revoke until left", () => {
    expect(nextStatus("PENDING", "NONE", "APPROVE")).toBe("APPROVED");
    expect(nextStatus("PENDING", "NONE", "REJECT")).toBe("REJECTED");
    expect(nextStatus("APPROVED", "NONE", "CANCEL")).toBe("CANCELLED");
    expect(() => nextStatus("APPROVED", "ENTERED", "CANCEL")).toThrow();
    expect(nextStatus("APPROVED", "MET", "REVOKE")).toBe("REVOKED");
    expect(() => nextStatus("APPROVED", "EXITED", "REVOKE")).toThrow();
    expect(() => nextStatus("APPROVED", "NONE", "APPROVE")).toThrow();
  });
});

describe("scan verdicts", () => {
  const at = ["2026-12-10", "10:30"] as const;
  it("IN: only an approved pass, in its window, not already in", () => {
    expect(scanVerdict(pass(), "IN", ...at)).toBe("OK");
    expect(scanVerdict(pass({ status: "PENDING" }), "IN", ...at)).toBe("NOT_APPROVED");
    expect(scanVerdict(pass({ status: "CANCELLED" }), "IN", ...at)).toBe("CANCELLED");
    expect(scanVerdict(pass(), "IN", "2026-12-10", "13:00")).toBe("EXPIRED");
    expect(scanVerdict(pass({ movement: "ENTERED" }), "IN", ...at)).toBe("ALREADY_INSIDE");
    expect(scanVerdict(pass({ movement: "EXITED" }), "IN", ...at)).toBe("ALREADY_LEFT");
  });
  it("MET: the host, or the gate on their behalf; only once inside", () => {
    expect(scanVerdict(pass({ movement: "ENTERED" }), "MET", ...at, { asHost: true })).toBe("OK");
    expect(scanVerdict(pass({ movement: "ENTERED" }), "MET", ...at)).toBe("NOT_HOST");
    expect(scanVerdict(pass({ movement: "ENTERED" }), "MET", ...at, { onBehalf: true })).toBe("OK");
    expect(scanVerdict(pass(), "MET", ...at, { asHost: true })).toBe("NOT_INSIDE");
    expect(scanVerdict(pass({ movement: "MET" }), "MET", ...at, { asHost: true })).toBe("ALREADY_MET");
  });
  it("OUT: any time once inside, met or not; a revoked visitor still inside can be let out", () => {
    expect(scanVerdict(pass({ movement: "ENTERED" }), "OUT", "2026-12-10", "23:00")).toBe("OK");
    expect(scanVerdict(pass({ movement: "MET" }), "OUT", ...at)).toBe("OK");
    expect(scanVerdict(pass(), "OUT", ...at)).toBe("NOT_INSIDE");
    expect(scanVerdict(pass({ status: "REVOKED", movement: "ENTERED" }), "OUT", ...at)).toBe("OK");
    expect(scanVerdict(pass({ status: "REVOKED" }), "IN", ...at)).toBe("REVOKED");
  });
  it("public state follows the same rules", () => {
    expect(publicState(pass(), ...at)).toBe("VALID_NOW");
    expect(publicState(pass({ movement: "MET" }), ...at)).toBe("MET");
    expect(publicState(pass({ status: "REVOKED" }), ...at)).toBe("REVOKED");
    expect(publicState(pass(), "2026-12-11", "09:00")).toBe("EXPIRED");
  });
});

describe("codes", () => {
  it("20 characters from random bytes, no look-alike letters", () => {
    const c = codeFromBytes(new Uint8Array(24).map((_, i) => i * 37));
    expect(c).toMatch(CODE_RE);
    expect(c).not.toMatch(/[01OI]/);
  });
  it("reads a scanned link, a bare code or a pass number", () => {
    const code = "ABCDEFGHJKLMNPQRSTUV";
    expect(readScanned(`https://app.example/visitor-pass/${code}`)).toEqual({ code });
    expect(readScanned(code.toLowerCase())).toEqual({ code });
    expect(readScanned(" vp-20261210-007 ")).toEqual({ passNumber: "VP-20261210-007" });
    expect(readScanned("vwu-vp-20261210-007")).toEqual({ passNumber: "VWU-VP-20261210-007" });
    expect(readScanned("hello")).toBeNull();
    expect(formatPassNumber("2026-12-10", 7)).toBe("VP-20261210-007");
    expect(formatPassNumber("2026-12-10", 7, "VWU")).toBe("VWU-VP-20261210-007");
  });
});
