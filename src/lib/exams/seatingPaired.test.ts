import { describe, expect, it } from "vitest";
import type { SeatingStudent } from "@/types/examSeating";
import { allocatePaired, pairedUnplacedCount, validatePairedRoom } from "./seatingPaired";

const students = (group: string, n: number): SeatingStudent[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${group}${i + 1}`, rollNumber: `${group}${String(i + 1).padStart(3, "0")}`, name: `${group} ${i + 1}`, sectionId: group, sectionLabel: group, group }));
const room = (n: number) => ({ roomId: `r${n}`, name: `${200 + n}`, block: "A", floor: 2, benches: 24, perBench: 2 });

describe("paired seating", () => {
  it("CSE 210 in seat A, Civil 60 then Mech 60 in seat B, rooms of 24 benches x 2: Mech starts in a new room", () => {
    const rooms = Array.from({ length: 9 }, (_, i) => room(i + 1));
    const r = allocatePaired(rooms, [students("CSE", 210), [...students("CIVIL", 60), ...students("MECH", 60)]]);
    expect(r.unplaced).toEqual([]);
    const seatA = (k: number) => r.rooms[k].students.filter((s) => s.layer === 1);
    const seatB = (k: number) => r.rooms[k].students.filter((s) => s.layer === 2);
    // Room 1: bench 1 = CSE 1 + CIVIL 1
    expect(r.rooms[0].students.filter((s) => s.bench === 1).map((s) => s.id)).toEqual(["CSE1", "CIVIL1"]);
    // Room 3: CSE 49-72 beside Civil 49-60 only (benches 1-12); seat B stays empty on benches 13-24.
    expect(seatA(2).map((s) => s.id)[0]).toBe("CSE49");
    expect(seatA(2)).toHaveLength(24);
    expect(seatB(2).map((s) => s.id)).toEqual(students("CIVIL", 60).slice(48).map((s) => s.id));
    expect(seatB(2).at(-1)?.bench).toBe(12);
    // Mech starts at bench 1 of room 4: 24 + 24 + 12.
    expect(seatB(3)[0]).toMatchObject({ id: "MECH1", bench: 1 });
    expect([3, 4, 5, 6].map((k) => seatB(k).length)).toEqual([24, 24, 12, 0]);
    // CSE fills seat A throughout: 8 rooms of 24, then 18.
    expect(r.rooms.map((x) => x.students.filter((s) => s.layer === 1).length)).toEqual([24, 24, 24, 24, 24, 24, 24, 24, 18]);
    // No room holds two branches in one seat.
    for (const x of r.rooms) for (const seat of [1, 2]) expect(new Set(x.students.filter((s) => s.layer === seat).map((s) => s.group)).size).toBeLessThanOrEqual(1);
    expect(r.rooms.every((x) => validatePairedRoom(x) === null)).toBe(true);
  });

  it("a branch that ends exactly at a room's last bench leaves no gap; sections of one branch follow each other", () => {
    const twoSections = [...students("CSE", 24).map((s) => ({ ...s, sectionId: "A" })), ...students("CSE", 10).map((s) => ({ ...s, id: `B${s.id}`, sectionId: "B" }))];
    const r = allocatePaired([room(1), room(2)], [[...students("IT", 24), ...students("AIDS", 5)], twoSections]);
    expect(r.rooms[0].students.filter((s) => s.layer === 1).map((s) => s.group)).toEqual(Array(24).fill("IT"));
    expect(r.rooms[1].students.find((s) => s.layer === 1 && s.bench === 1)?.group).toBe("AIDS");
    // CSE section B follows section A straight on (same branch): room 2 benches 1-10.
    expect(r.rooms[1].students.filter((s) => s.layer === 2).map((s) => s.bench)).toEqual(Array.from({ length: 10 }, (_, i) => i + 1));
  });

  it("three seats; a room ends once every seat's branch has ended in it; the next branches start the next room", () => {
    const three = { ...room(1), perBench: 3 };
    const r = allocatePaired([three, { ...room(2), perBench: 3 }], [[...students("A", 5), ...students("D", 3)], students("B", 8), students("C", 2)]);
    // Room 1: A 5 (benches 1-5), B 8 (1-8), C 2 (1-2) - it ends at bench 8; D waits for room 2.
    expect(r.rooms[0].students.filter((s) => s.group === "D")).toEqual([]);
    expect(Math.max(...r.rooms[0].students.map((s) => s.bench ?? 0))).toBe(8);
    expect(r.rooms[1].students.map((s) => [s.group, s.bench, s.layer])).toEqual([["D", 1, 1], ["D", 2, 1], ["D", 3, 1]]);
    expect(r.unplaced).toEqual([]);
  });

  it("a one-seat room takes Seat B once Seat A has finished, instead of standing empty", () => {
    const single = { ...room(2), benches: 20, perBench: 1 };
    const r = allocatePaired([room(1), single], [students("CSE", 24), [...students("IT", 24), ...students("CSBS", 13)]]);
    expect(r.unplaced).toEqual([]);
    expect(r.rooms[1].students.map((s) => [s.group, s.layer])).toEqual(Array(13).fill(["CSBS", 1]));
    // While Seat A still has students, a one-seat room starts with Seat A; once it ends there, Seat B fills the rest.
    const r2 = allocatePaired([room(1), single], [students("CSE", 30), students("IT", 30)]);
    expect(r2.rooms[1].students.map((s) => [s.group, s.bench])).toEqual([...Array.from({ length: 6 }, (_, i) => ["CSE", i + 1]), ...Array.from({ length: 6 }, (_, i) => ["IT", i + 7])]);
    expect(r2.unplaced).toEqual([]);
  });

  it("a one-seat room goes on with the other seat's section when one ends, never the next section of the same seat (B-210A)", () => {
    const sec = (group: string, name: string, n: number) => students(group, n).map((st) => ({ ...st, id: `${name}${st.id}`, sectionId: name }));
    const seatA = [...sec("CSE", "CSE-C", 65), ...sec("CSE", "CSE-D", 30)];
    const seatB = sec("CSBS", "CSBS", 61);
    const one = (n: number, benches: number) => ({ ...room(n), benches, perBench: 1 });
    const r = allocatePaired([room(1), room(2), one(3, 30), one(4, 30)], [seatA, seatB], { sectionBreaks: true });
    expect(r.unplaced).toEqual([]);
    const runs = (i: number) => r.rooms[i].students.reduce<string[]>((acc, s) => (acc[acc.length - 1] === s.sectionId ? acc : [...acc, s.sectionId]), []);
    expect(runs(2)).toEqual(["CSE-C", "CSBS"]);
    expect(r.rooms[2].students.length).toBe(30);
    expect(r.rooms[2].students.filter((s) => s.sectionId === "CSBS")[0].bench).toBe(18);
    expect(runs(3)).toEqual(["CSE-D"]);
    r.rooms.forEach((room) => expect(validatePairedRoom(room)).toBeNull());
    // Two-seat rooms never change: a finished seat stays empty.
    expect(r.rooms[1].students.filter((s) => s.layer === 2).every((s) => s.sectionId === "CSBS")).toBe(true);
    expect(r.rooms[1].students.filter((s) => s.layer === 1).every((s) => s.sectionId === "CSE-C")).toBe(true);
  });

  it("with section breaks each section starts in a new room; without, sections follow each other", () => {
    const sec = (name: string, n: number) => students("CSE", n).map((st) => ({ ...st, id: `${name}${st.id}`, sectionId: name }));
    const cse = [...sec("A", 30), ...sec("B", 10)];
    const off = allocatePaired([room(1), room(2)], [cse, students("IT", 40)]);
    expect(off.rooms[1].students.filter((s) => s.layer === 1).map((s) => s.sectionId)).toEqual([...Array(6).fill("A"), ...Array(10).fill("B")]);
    const on = allocatePaired([room(1), room(2), room(3)], [cse, students("IT", 40)], { sectionBreaks: true });
    expect(on.rooms[1].students.filter((s) => s.layer === 1).map((s) => s.sectionId)).toEqual(Array(6).fill("A"));
    expect(on.rooms[2].students.filter((s) => s.layer === 1).map((s) => [s.sectionId, s.bench])[0]).toEqual(["B", 1]);
    expect(on.unplaced).toEqual([]);
    // The screen's count with sections as the units.
    expect(pairedUnplacedCount([{ benches: 24, perBench: 2 }, { benches: 24, perBench: 2 }], [[{ group: "CSE|A", count: 30 }, { group: "CSE|B", count: 10 }], [{ group: "IT", count: 40 }]])).toBe(10);
  });

  it("students a new branch can't reach come back unplaced, and the build screen counts them first", () => {
    // Seat B: IT 20 then CSBS 10 in one room of 24 x 2 - CSBS would need a second room.
    const r = allocatePaired([room(1)], [students("CSE", 24), [...students("IT", 20), ...students("CSBS", 10)]]);
    expect(r.unplaced.map((s) => s.group)).toEqual(Array(10).fill("CSBS"));
    expect(pairedUnplacedCount([{ benches: 24, perBench: 2 }], [[{ group: "CSE", count: 24 }], [{ group: "IT", count: 20 }, { group: "CSBS", count: 10 }]])).toBe(10);
    expect(pairedUnplacedCount([{ benches: 24, perBench: 2 }, { benches: 24, perBench: 2 }], [[{ group: "CSE", count: 24 }], [{ group: "IT", count: 20 }, { group: "CSBS", count: 10 }]])).toBe(0);
    // A one-seat room starts with Seat A, and Seat B fills what Seat A leaves.
    expect(pairedUnplacedCount([{ benches: 30, perBench: 1 }], [[{ group: "CSE", count: 10 }], [{ group: "IT", count: 5 }]])).toBe(0);
    expect(pairedUnplacedCount([{ benches: 12, perBench: 1 }], [[{ group: "CSE", count: 10 }], [{ group: "IT", count: 5 }]])).toBe(3);
  });

  it("students the rooms can't hold come back unplaced; a bench never holds one group twice", () => {
    const r = allocatePaired([room(1)], [students("CSE", 30), students("ECE", 10)]);
    expect(r.unplaced.map((s) => s.id)).toEqual(["CSE25", "CSE26", "CSE27", "CSE28", "CSE29", "CSE30"]);
    const bad = { ...r.rooms[0], students: [...r.rooms[0].students.slice(0, 1), { ...r.rooms[0].students[0], id: "x", layer: 2 }] };
    expect(validatePairedRoom(bad)).toContain("two students of CSE");
  });
});

import { noticeBoardHTML, shortSection, signatureSheetChoices, signatureSheetsHTML, type SheetExam } from "@/lib/pdf/examSeatingTemplate";
import type { ExamSeatingPlan } from "@/types/examSeating";

describe("seating documents", () => {
  it("print a section short: year, course code, section", () => {
    expect(shortSection("Artificial Intelligence and Data Science · 1st Year · AIDS-A", "B.TECH")).toBe("I B.TECH. AIDS-A");
    expect(shortSection("Civil Engineering · 2nd Year · CE-A")).toBe("II CE-A");
  });

  it("the notice board ends with the Controller of Examinations' signature, after every room", () => {
    const { rooms } = allocatePaired([room(1)], [students("CSE", 10), students("IT", 10)]);
    const html = noticeBoardHTML({ name: "College" }, { name: "Mid-2", rooms, sections: [], unplaced: [] } as unknown as ExamSeatingPlan);
    expect(html).toContain("Controller of Examinations");
    expect(html.indexOf("Controller of Examinations")).toBeGreaterThan(html.lastIndexOf("</table>"));
  });

  it("signature sheets print one exam date, or one exam of that date, at a time", () => {
    const { rooms } = allocatePaired([room(1), room(2)], [students("CSE", 30), students("IT", 30)]);
    const plan = { name: "Mid-2", rooms, sections: [], unplaced: [] } as unknown as ExamSeatingPlan;
    const exam = (date: string, time: string, code: string): SheetExam => ({ date, time, subjects: [{ name: `Subject ${code}`, code }] });
    const exams: Record<string, SheetExam[]> = {
      CSE: [exam("2027-01-05", "10:00-11:30", "CS1"), exam("2027-01-06", "10:00-11:30", "CS2")],
      IT: [exam("2027-01-05", "10:00-11:30", "IT1"), exam("2027-01-06", "14:00-15:30", "IT2")],
    };
    const examsOf = (g: string) => exams[g] ?? [];
    // Both rooms hold CSE and IT: 2 rooms x 2 branches a day.
    expect(signatureSheetsHTML({ name: "C" }, plan, examsOf)).toHaveLength(8);
    const day1 = signatureSheetsHTML({ name: "C" }, plan, examsOf, { date: "2027-01-05" });
    expect(day1).toHaveLength(4);
    expect(day1.every((h) => h.includes("05/01/2027"))).toBe(true);
    const days = signatureSheetChoices(plan, examsOf);
    expect(days.map((d) => d.date)).toEqual(["2027-01-05", "2027-01-06"]);
    expect(days[1].exams.map((e) => e.groups)).toEqual([["CSE"], ["IT"]]); // forenoon first
    const it2 = signatureSheetsHTML({ name: "C" }, plan, examsOf, { date: "2027-01-06", exam: days[1].exams[1].key });
    expect(it2).toHaveLength(2);
    expect(it2.every((h) => h.includes("(IT2)") && !h.includes("CS2"))).toBe(true);
    expect(signatureSheetsHTML({ name: "C" }, plan, examsOf, { date: "2027-02-01" })).toEqual([]);
  });
});
