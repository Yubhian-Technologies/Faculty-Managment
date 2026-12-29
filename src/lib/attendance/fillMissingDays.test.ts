import { describe, expect, it } from "vitest";
import type { Firestore } from "firebase-admin/firestore";
import { holidayNamesByDepartment } from "@/lib/leave/holidaysCount";
import { fillMissingDays } from "./fillMissingDays";
import { istDateKey, istMonthBounds } from "./istTime";

const { monthStart, monthEnd } = istMonthBounds(2026, 12);
const NOW = new Date("2026-12-27T10:00:00+05:30");
const REGISTERED = new Date("2026-12-01T09:00:00+05:30");
const ctx = { collegeId: "c1", facultyId: "u1", facultyName: "A", department: "CSE" };

/** Only the holidays read: colleges/{id}/holidays filtered by date. */
function dbWithHolidays(holidays: Record<string, unknown>[]): Firestore {
  const query = { where: () => query, get: async () => ({ docs: holidays.map((h) => ({ data: () => h })) }) };
  return { collection: () => ({ doc: () => ({ collection: () => query }) }) } as unknown as Firestore;
}
const on = (ymd: string, rest: Record<string, unknown> = {}) => ({ date: { toDate: () => new Date(`${ymd}T00:00:00Z`) }, ...rest });

async function namesFor(holidays: Record<string, unknown>[], department: string) {
  return (await holidayNamesByDepartment(dbWithHolidays(holidays), "c1", monthStart, monthEnd))(department);
}

function fill(names: Map<string, string>, opts: { registeredAt?: Date | null; working?: string[]; real?: Parameters<typeof fillMissingDays>[0] } = {}) {
  const out = fillMissingDays(opts.real ?? [], monthStart, monthEnd, opts.registeredAt === undefined ? REGISTERED : opts.registeredAt, ctx, NOW, new Set(opts.working ?? []), names);
  return new Map(out.map((r) => [istDateKey(r.date as unknown as Date), r]));
}

describe("holidays in filled-in attendance days", () => {
  it("shows a declared holiday as Holiday with its name, not Not Checked In", async () => {
    const days = fill(await namesFor([on("2026-12-25", { name: "Christmas", appliesTo: "BOTH" })], "CSE"));
    expect(days.get("2026-12-25")).toMatchObject({ status: "HOLIDAY", remarks: "Christmas" });
    expect(days.get("2026-12-24")?.status).toBe("NOT_CHECKED_IN");
  });

  it("shows the holiday even before face registration", async () => {
    const days = fill(await namesFor([on("2026-12-25", { name: "Christmas" })], "CSE"), { registeredAt: null });
    expect(days.get("2026-12-25")?.status).toBe("HOLIDAY");
    expect(days.has("2026-12-24")).toBe(false);
  });

  it("ignores students-only and years-only holidays", async () => {
    const names = await namesFor([on("2026-12-24", { appliesTo: "STUDENTS" }), on("2026-12-23", { years: [1] })], "CSE");
    expect(names.size).toBe(0);
  });

  it("gives a branch holiday to that department only", async () => {
    const list = [on("2026-12-23", { name: "Fest", departments: ["ECE"] })];
    expect((await namesFor(list, "ece")).get("2026-12-23")).toBe("Fest");
    expect((await namesFor(list, "CSE")).size).toBe(0);
  });

  it("wins over a Working Day override, as check-in does", async () => {
    const days = fill(await namesFor([on("2026-12-25", { name: "Christmas" })], "CSE"), { working: ["2026-12-25"] });
    expect(days.get("2026-12-25")?.status).toBe("HOLIDAY");
  });

  it("never replaces a real record", async () => {
    const real = [{ id: "r1", date: new Date("2026-12-25T00:00:00+05:30"), status: "PRESENT" }] as unknown as Parameters<typeof fillMissingDays>[0];
    const days = fill(await namesFor([on("2026-12-25")], "CSE"), { real });
    expect(days.get("2026-12-25")?.status).toBe("PRESENT");
  });

  it("does not add a holiday that has not arrived yet", async () => {
    const days = fill(await namesFor([on("2026-12-31")], "CSE"));
    expect(days.has("2026-12-31")).toBe(false);
  });
});
