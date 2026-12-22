import { describe, expect, it } from "vitest";
import {
  DEFAULT_THEATRE, allSeatIds, noSuchSeatMessage, parseSeatList, unknownSeats, alternatingRowSeats, audienceForGender, bookingClosedReason, canCancelTicket, canStudentSeeShow, cleanFoodItemInput, foodIcon,
  cleanShowInput, effectiveShowStatus, foodWindowOpen, parseDelayMinutes, isValidSeat, parseIstLocal, rowSeatCounts, scanVerdict, studentEligibility, totalSeats,
} from "./rules";

const MIN = 60_000;
const START = Date.parse("2026-12-10T19:00:00+05:30");
const END = START + 150 * MIN;
const show = { status: "OPEN" as const, startsAtMs: START, endsAtMs: END };

describe("eligibility", () => {
  it("maps gender to audience", () => {
    expect(audienceForGender("Male")).toBe("BOYS");
    expect(audienceForGender("female")).toBe("GIRLS");
    expect(audienceForGender("Other")).toBeNull();
    expect(audienceForGender(undefined)).toBeNull();
  });
  it("needs a hosteller with a gender", () => {
    expect(studentEligibility({ hosteller: false, gender: "Male" }).ok).toBe(false);
    expect(studentEligibility({ gender: "Male" }).ok).toBe(false);
    expect(studentEligibility({ hosteller: true }).ok).toBe(false);
    expect(studentEligibility({ hosteller: true, gender: "Female" })).toEqual({ ok: true, audience: "GIRLS" });
  });
  it("shows only the student's own audience", () => {
    expect(canStudentSeeShow({ hosteller: true, gender: "Male" }, { audience: "BOYS" })).toBe(true);
    expect(canStudentSeeShow({ hosteller: true, gender: "Male" }, { audience: "GIRLS" })).toBe(false);
    expect(canStudentSeeShow({ hosteller: false, gender: "Male" }, { audience: "BOYS" })).toBe(false);
  });
});

describe("seats", () => {
  it("skips blocked seats and validates ids", () => {
    expect(allSeatIds({ rows: 2, seatsPerRow: 3, rowSeats: [3, 3] }, ["A2"])).toEqual(["A1", "A3", "B1", "B2", "B3"]);
    const g = { rows: 2, seatsPerRow: 3, rowSeats: [3, 3], blockedSeats: ["A2"] };
    expect(isValidSeat(g, "B3")).toBe(true);
    expect(isValidSeat(g, "A2")).toBe(false);
    expect(isValidSeat(g, "C1")).toBe(false);
    expect(isValidSeat(g, "A4")).toBe(false);
    expect(isValidSeat(g, "a1")).toBe(false);
  });
});

describe("theatre layout (A-L, 12 / 14 alternating)", () => {
  const rowSeats = alternatingRowSeats(DEFAULT_THEATRE.rows, DEFAULT_THEATRE.seatsPerRow, DEFAULT_THEATRE.altSeatsPerRow);
  const g = { rows: 12, seatsPerRow: 12, rowSeats, blockedSeats: [] as string[] };
  it("has 12 rows alternating 12 and 14 seats, 156 in all", () => {
    expect(rowSeats).toEqual([12, 14, 12, 14, 12, 14, 12, 14, 12, 14, 12, 14]);
    expect(totalSeats(g)).toBe(156);
    expect(allSeatIds(g)).toHaveLength(156);
  });
  it("gives each row its own width", () => {
    expect(isValidSeat(g, "A12")).toBe(true);
    expect(isValidSeat(g, "A13")).toBe(false);
    expect(isValidSeat(g, "B14")).toBe(true);
    expect(isValidSeat(g, "L14")).toBe(true);
    expect(isValidSeat(g, "L15")).toBe(false);
    expect(isValidSeat(g, "M1")).toBe(false);
  });
  it("gives older plain-grid shows (no row counts) the theatre layout, keeping their blocked seats", () => {
    expect(rowSeatCounts({ rows: 10, seatsPerRow: 12 })).toEqual(rowSeats);
    expect(totalSeats({ rows: 10, seatsPerRow: 12, blockedSeats: ["H7"] })).toBe(155);
    const old = { rows: 10, seatsPerRow: 12, blockedSeats: ["H7"] };
    expect(isValidSeat(old, "J12")).toBe(true);
    expect(isValidSeat(old, "B14")).toBe(true);
    expect(isValidSeat(old, "L14")).toBe(true);
    expect(isValidSeat(old, "H7")).toBe(false);
  });
  it("builds the layout from the form", () => {
    const r = cleanShowInput({ movieName: "F", audience: "BOYS", startsAt: "2026-12-10T19:00", endsAt: "2026-12-10T21:30", rows: 12, seatsPerRow: 12, altSeatsPerRow: 14, maxSeatsPerStudent: 2 });
    expect(r.ok && r.value.rowSeats).toEqual(rowSeats);
    const same = cleanShowInput({ movieName: "F", audience: "BOYS", startsAt: "2026-12-10T19:00", endsAt: "2026-12-10T21:30", rows: 2, seatsPerRow: 5, maxSeatsPerStudent: 1 });
    expect(same.ok && same.value.rowSeats).toEqual([5, 5]);
    expect(cleanShowInput({ movieName: "F", audience: "BOYS", startsAt: "2026-12-10T19:00", endsAt: "2026-12-10T21:30", rows: 2, seatsPerRow: 5, altSeatsPerRow: 99, maxSeatsPerStudent: 1 }).ok).toBe(false);
  });
});

describe("typed seat numbers", () => {
  const g = { rows: 12, seatsPerRow: 12, rowSeats: alternatingRowSeats(12, 12, 14) };
  it("reads a typed list", () => {
    expect(parseSeatList("a1, h7  Z9;a1")).toEqual(["A1", "H7", "Z9"]);
    expect(parseSeatList("  ")).toEqual([]);
  });
  it("finds the seats that do not exist", () => {
    expect(unknownSeats(g, ["A1", "A12", "A13", "B14", "M1", "H0", "7H"])).toEqual(["A13", "M1", "H0", "7H"]);
    expect(noSuchSeatMessage(["Z9"])).toBe("There is no seat with the number Z9.");
  });
});

describe("show form", () => {
  const ok = { movieName: "Film", audience: "BOYS", startsAt: "2026-12-10T19:00", endsAt: "2026-12-10T21:30", rows: 5, seatsPerRow: 10, maxSeatsPerStudent: 2 };
  it("reads IST times", () => {
    expect(parseIstLocal("2026-12-10T19:00")).toBe(START);
    expect(parseIstLocal("garbage")).toBeNull();
  });
  it("accepts a good form", () => {
    const r = cleanShowInput(ok);
    expect(r.ok && r.value.startsAtMs).toBe(START);
  });
  it.each([
    [{ movieName: " " }, "movie name"],
    [{ audience: "ALL" }, "Boys or Girls"],
    [{ endsAt: "2026-12-10T18:00" }, "after the start"],
    [{ rows: 0 }, "Rows"],
    [{ maxSeatsPerStudent: 9999 }, "Seats per student"],
    [{ blockedSeats: ["Z9"] }, "no seat with the number Z9"],
    [{ blockedSeats: ["A1", "A13", "m1"] }, "no seat with the number A13, M1"],
    [{ posterUrl: "javascript:alert(1)" }, "uploaded image"],
  ])("refuses %j", (patch, text) => {
    const r = cleanShowInput({ ...ok, ...patch });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.toLowerCase()).toContain(String(text).toLowerCase());
  });
});

describe("windows", () => {
  it("booking closes at start, when not open, or cancelled", () => {
    expect(bookingClosedReason(show, START - 1)).toBeNull();
    expect(bookingClosedReason(show, START)).toMatch(/started/);
    expect(bookingClosedReason({ ...show, status: "CLOSED" }, START - 1)).toMatch(/not open/);
    expect(bookingClosedReason({ ...show, status: "CANCELLED" }, START - 1)).toMatch(/cancelled/);
  });
  it("cancel closes 30 minutes before", () => {
    expect(canCancelTicket(show, START - 31 * MIN)).toBe(true);
    expect(canCancelTicket(show, START - 29 * MIN)).toBe(false);
  });
  it("food opens 30 minutes before and ends with the show", () => {
    expect(foodWindowOpen(show, START - 31 * MIN)).toBe(false);
    expect(foodWindowOpen(show, START - 29 * MIN)).toBe(true);
    expect(foodWindowOpen(show, END + 1)).toBe(false);
  });
});

describe("scan verdict", () => {
  const ticket = { status: "ACTIVE" as const, showId: "s1" };
  it("lets a live ticket in once, for its own show, in the entry window", () => {
    expect(scanVerdict(ticket, show, "s1", START - 30 * MIN).ok).toBe(true);
    expect(scanVerdict(ticket, show, "s1", START + 30 * MIN).ok).toBe(true);
  });
  it.each([
    ["other show", { ...ticket, showId: "s2" }, show, START, "WRONG_SHOW"],
    ["used", { ...ticket, status: "USED" as const }, show, START, "USED"],
    ["cancelled", { ...ticket, status: "CANCELLED" as const }, show, START, "CANCELLED"],
    ["show cancelled", ticket, { ...show, status: "CANCELLED" as const }, START, "SHOW_CANCELLED"],
    ["too early", ticket, show, START - 61 * MIN, "TOO_EARLY"],
    ["after the show", ticket, show, END + 1, "SHOW_OVER"],
  ])("refuses %s", (_n, t, s, now, code) => {
    const v = scanVerdict(t, s, "s1", now);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.code).toBe(code);
  });
});

describe("food item form", () => {
  it("validates", () => {
    expect(cleanFoodItemInput({ name: "Popcorn", price: 80 })).toEqual({ ok: true, value: { name: "Popcorn", price: 80, available: true } });
    expect(cleanFoodItemInput({ name: "", price: 1 }).ok).toBe(false);
    // the photo is only touched when the request carries it
    expect(cleanFoodItemInput({ name: "Popcorn", price: 80, imageUrl: "https://x/y.png" })).toEqual({ ok: true, value: { name: "Popcorn", price: 80, available: true, imageUrl: "https://x/y.png" } });
    expect((cleanFoodItemInput({ name: "Popcorn", price: 80, imageUrl: "" }) as { value: { imageUrl?: string } }).value.imageUrl).toBe("");
    expect(cleanFoodItemInput({ name: "Popcorn", price: 80, imageUrl: "javascript:1" }).ok).toBe(false);
    expect(foodIcon("Cheese Pizza")).toBe("Pizza");
    expect(foodIcon("Salted POPCORN")).toBe("Popcorn");
    expect(foodIcon("Pop corn")).toBe("Popcorn");
    expect(foodIcon("Something new")).toBe("Utensils");
    expect(cleanFoodItemInput({ name: "x", price: -1 }).ok).toBe(false);
  });
});

describe("delay amount", () => {
  it("reads hours:minutes or plain minutes, 1 minute to 12 hours", () => {
    expect(parseDelayMinutes("1:45")).toBe(105);
    expect(parseDelayMinutes("30")).toBe(30);
    expect(parseDelayMinutes(" 12:00 ")).toBe(720);
    expect(parseDelayMinutes("1d")).toBe(1440);
    expect(parseDelayMinutes("2d")).toBe(2880);
    expect(parseDelayMinutes("1d 3:30")).toBe(1440 + 210);
    for (const bad of ["", "0", "0:00", "1:75", "31d", "abc", "-5", "1.5", "d"]) expect(parseDelayMinutes(bad)).toBeNull();
  });
});

describe("no food at a show", () => {
  it("keeps food closed when the show serves none", () => {
    const show = { status: "OPEN" as const, startsAtMs: 1_000_000, endsAtMs: 2_000_000 };
    expect(foodWindowOpen(show, 1_500_000)).toBe(true);
    expect(foodWindowOpen({ ...show, foodAvailable: false }, 1_500_000)).toBe(false);
  });
});

describe("state shown to the admin", () => {
  const show = { startsAtMs: 1000, endsAtMs: 5000 };
  it("an open show reads closed once it starts and ended once it is over", () => {
    expect(effectiveShowStatus({ ...show, status: "OPEN" }, 999)).toBe("OPEN");
    expect(effectiveShowStatus({ ...show, status: "OPEN" }, 1000)).toBe("CLOSED");
    expect(effectiveShowStatus({ ...show, status: "OPEN" }, 5000)).toBe("ENDED");
    expect(effectiveShowStatus({ ...show, status: "DRAFT" }, 999)).toBe("DRAFT");
    expect(effectiveShowStatus({ ...show, status: "CLOSED" }, 999)).toBe("CLOSED");
    expect(effectiveShowStatus({ ...show, status: "CANCELLED" }, 6000)).toBe("CANCELLED");
  });
});
