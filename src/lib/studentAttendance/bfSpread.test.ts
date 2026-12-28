import { describe, expect, it } from "vitest";
import { candidateSlots, evenPick, spreadBroughtForward } from "./bfSpread";

const thursdays = ["2026-09-03", "2026-09-10", "2026-09-17", "2026-09-24", "2026-10-01", "2026-10-08", "2026-10-15", "2026-10-22", "2026-10-29", "2026-11-05", "2026-11-12"];
const dayOf = () => "THU";
const slots = new Map([["THU", [8, 6, 7]]]);

describe("brought-forward totals laid out as dated classes", () => {
  it("lists the timetable periods on the class days, leaving out skipped days", () => {
    const c = candidateSlots(thursdays, slots, dayOf, (d) => d === "2026-10-01");
    expect(c).toHaveLength(30);
    expect(c.slice(0, 3)).toEqual([{ date: "2026-09-03", periodNumber: 6 }, { date: "2026-09-03", periodNumber: 7 }, { date: "2026-09-03", periodNumber: 8 }]);
    expect(c.some((x) => x.date === "2026-10-01")).toBe(false);
  });

  it("picks evenly", () => {
    expect(evenPick(10, 5)).toEqual([1, 3, 5, 7, 9]);
    expect(evenPick(3, 5)).toEqual([0, 1, 2]);
    expect(evenPick(4, 0)).toEqual([]);
  });

  it("keeps 27 of 33 periods and gives every student exactly their held / attended", () => {
    const cands = candidateSlots(thursdays, slots, dayOf);
    const students = [
      { id: "a", held: 27, attended: 24 }, { id: "b", held: 27, attended: 27 },
      { id: "c", held: 21, attended: 15 }, { id: "d", held: 27, attended: 3 },
    ];
    const s = spreadBroughtForward(cands, students)!;
    expect(s.columns).toHaveLength(27);
    // whole days: 9 of the 11 Thursdays, each with all 3 periods of the lab
    const perDay = new Map<string, number>();
    for (const c of s.columns) perDay.set(c.date, (perDay.get(c.date) ?? 0) + 1);
    expect([...perDay.values()]).toEqual(Array(9).fill(3));
    expect(s.columns.every((c) => c.rebuilt)).toBe(true);
    expect(s.columns.map((c) => c.date)).toEqual([...s.columns.map((c) => c.date)].sort());
    for (const st of students) {
      const row = s.cells.get(st.id)!;
      expect(row.filter((m) => m !== "-")).toHaveLength(st.held);
      expect(row.filter((m) => m === "P")).toHaveLength(st.attended);
    }
    // joined later: "-" on the first classes only
    expect(s.cells.get("c")!.slice(0, 6)).toEqual(["-", "-", "-", "-", "-", "-"]);
    expect(s.cells.get("c")![6]).not.toBe("-");
    // the same input, the same register
    expect(spreadBroughtForward(cands, students)!.cells.get("a")).toEqual(s.cells.get("a"));
  });

  it("does not put every student's absence on the same class", () => {
    const cands = candidateSlots(thursdays, slots, dayOf);
    const students = Array.from({ length: 30 }, (_, k) => ({ id: `student-${k}`, held: 27, attended: 26 }));
    const s = spreadBroughtForward(cands, students)!;
    const absentAt = new Set(students.map((st) => s.cells.get(st.id)!.indexOf("A")));
    expect(absentAt.size).toBeGreaterThan(5);
  });

  it("marks a whole lab day absent when the absences fill one, the rest as single periods", () => {
    const s = spreadBroughtForward(candidateSlots(thursdays, slots, dayOf), [{ id: "a", held: 27, attended: 23 }])!;
    const row = s.cells.get("a")!;
    const byDay = new Map<string, string>();
    s.columns.forEach((c, i) => byDay.set(c.date, (byDay.get(c.date) ?? "") + row[i]));
    const days = [...byDay.values()];
    expect(days.filter((d) => d === "AAA")).toHaveLength(1);
    expect(days.join("").split("A").length - 1).toBe(4);
  });

  it("cuts only the last day kept when the held classes don't fill whole days", () => {
    const s = spreadBroughtForward(candidateSlots(thursdays, slots, dayOf), [{ id: "a", held: 26, attended: 26 }])!;
    const perDay = new Map<string, number>();
    for (const c of s.columns) perDay.set(c.date, (perDay.get(c.date) ?? 0) + 1);
    expect([...perDay.values()]).toEqual([...Array(8).fill(3), 2]);
  });

  it("rebuilds nothing when the timetable has fewer periods than were held", () => {
    expect(spreadBroughtForward(candidateSlots(thursdays.slice(0, 5), slots, dayOf), [{ id: "a", held: 27, attended: 24 }])).toBeNull();
    expect(spreadBroughtForward(candidateSlots(thursdays, slots, dayOf), [{ id: "a", held: 0, attended: 0 }])).toBeNull();
  });
});
