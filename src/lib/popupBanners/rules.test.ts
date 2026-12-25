import { describe, expect, it } from "vitest";
import { endOfIstDayMs, is16by9, isForRole, runsOn } from "./rules";
import { markSeen, wasSeen } from "./seen";

const banner = { active: true, fromDate: "2026-12-24", toDate: "2026-12-26" };

describe("pop-up banner rules", () => {
  it("runs between its dates, both included, only while switched on", () => {
    expect(runsOn(banner, "2026-12-23")).toBe(false);
    expect(runsOn(banner, "2026-12-24")).toBe(true);
    expect(runsOn(banner, "2026-12-26")).toBe(true);
    expect(runsOn(banner, "2026-12-27")).toBe(false);
    expect(runsOn({ ...banner, active: false }, "2026-12-24")).toBe(false);
  });
  it("follows its holiday's date, and stops when the holiday is gone", () => {
    const linked = { ...banner, holidayId: "h1" };
    expect(runsOn(linked, "2026-12-25", "2026-12-25")).toBe(true);
    expect(runsOn(linked, "2026-12-24", "2026-12-25")).toBe(false);
    expect(runsOn(linked, "2026-12-25", undefined)).toBe(false);
  });
  it("matches the audience", () => {
    expect(isForRole("ALL", "STUDENT")).toBe(true);
    expect(isForRole("STUDENTS", "CLASS_LEADER")).toBe(true);
    expect(isForRole("STUDENTS", "HOD")).toBe(false);
    expect(isForRole("STAFF", "PANEL_MEMBER")).toBe(true);
    expect(isForRole("STAFF", "STUDENT")).toBe(false);
  });
  it("accepts 16:9 only", () => {
    expect(is16by9(1920, 1080)).toBe(true);
    expect(is16by9(1280, 720)).toBe(true);
    expect(is16by9(1080, 1080)).toBe(false);
    expect(is16by9(1600, 1200)).toBe(false);
  });
});

describe("seen flag", () => {
  it("lasts until midnight in India", () => {
    const map = new Map<string, string>();
    const store = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
    const evening = new Date("2026-12-24T18:00:00+05:30");
    expect(new Date(endOfIstDayMs(evening)).toISOString()).toBe("2026-12-24T18:30:00.000Z");
    expect(wasSeen(store, "b1", evening)).toBe(false);
    markSeen(store, "b1", evening);
    expect(wasSeen(store, "b1", new Date("2026-12-24T23:59:00+05:30"))).toBe(true);
    expect(wasSeen(store, "b1", new Date("2026-12-25T00:01:00+05:30"))).toBe(false);
  });
});
