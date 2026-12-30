import { describe, expect, it } from "vitest";
import { autoWeeks, durationLabel, cleanCalendar, cleanRevision, effectiveCalendar, compareWithStored, resolveSemester, suggestMap, templateRows, weeksOf, semesterHeading, displayDescription, type CalendarRow } from "./academicCalendar";

const r = (id: string, kind: CalendarRow["kind"], description: string, from: string, to = "", weeks?: number): CalendarRow => ({ id, kind, description, from, to, ...(weeks ? { weeks } : {}) });

// II B.Tech, 2026-27 (the printed calendar).
const s3 = [
  r("a", "INSTRUCTION", "I Unit of Instructions", "2026-07-20", "2026-09-12"), r("b", "MID_EXAM", "I Mid Examinations", "2026-09-07", "2026-09-12"),
  r("c", "INSTRUCTION", "II Unit of Instructions", "2026-09-14", "2026-10-17"), r("d", "HOLIDAYS", "Dasara Holidays", "2026-10-19", "2026-10-24"),
  r("e", "INSTRUCTION", "II Unit of Instructions (Continued...)", "2026-10-26", "2026-11-14"), r("f", "MID_EXAM", "II Mid Examinations", "2026-11-16", "2026-11-21"),
  r("g", "PREP_PRACTICAL", "Preparation & Practical Examinations", "2026-11-23", "2026-11-28"), r("h", "END_EXAM", "End Examinations", "2026-11-30", "2026-12-12"),
  r("i", "COMMENCEMENT", "Commencement of II Semester Class Work", "2026-12-14"),
];
const s4 = [
  r("j", "INSTRUCTION", "I Unit of Instructions", "2026-12-14", "2027-01-09"), r("k", "HOLIDAYS", "Sankranti Holidays", "2027-01-11", "2027-01-16"),
  r("l", "INSTRUCTION", "I Unit of Instructions (Continued...)", "2027-01-18", "2027-02-13"), r("m", "MID_EXAM", "I Mid Examinations", "2027-02-08", "2027-02-13"),
  r("n", "INSTRUCTION", "II Unit of Instructions", "2027-02-15", "2027-04-10"), r("o", "MID_EXAM", "II Mid Examinations", "2027-04-12", "2027-04-17"),
  r("p", "PREP_PRACTICAL", "Preparation & Practical Examinations", "2027-04-19", "2027-04-24"), r("q", "END_EXAM", "End Examinations", "2027-04-26", "2027-05-08"),
  r("t", "PROJECT", "Community Service Project", "2027-05-08", "2027-06-19"), r("u", "COMMENCEMENT", "Commencement of III B.Tech I Sem Class Work", "2027-06-21"),
];
const body = (over: Record<string, unknown> = {}) => ({
  catalogId: "btech", programme: "B.Tech", academicYear: "2026-27", year: 2, batch: "2025", refNo: "VIT/AS/ACD//2026", issuedOn: "2026-06-30",
  semesters: [{ semester: 3, rows: s3, map: suggestMap(s3) }, { semester: 4, rows: s4, map: suggestMap(s4) }], ...over,
});

describe("duration from the dates", () => {
  it("matches every duration printed on the calendar", () => {
    const printed = [8, 1, 5, 1, 3, 1, 1, 2, null, 4, 1, 4, 1, 8, 1, 1, 2, 6, null];
    expect([...s3, ...s4].map((x) => weeksOf(x))).toEqual(printed);
  });
  it("is at least one week and null for a bad range", () => {
    expect(autoWeeks("2026-07-01", "2026-07-01")).toBe(1);
    expect(autoWeeks("2026-07-02", "2026-07-01")).toBeNull();
    expect(autoWeeks("2026-07-02", "")).toBeNull();
  });
  it("a typed duration wins, but only when a To date exists", () => {
    expect(weeksOf(r("x", "OTHER", "x", "2026-07-20", "2026-09-12", 9))).toBe(9);
    expect(weeksOf(r("x", "OTHER", "x", "2026-07-20", "", 9))).toBeNull();
  });
  it("writes weeks and days like the printed calendar", () => {
    const l = (f: string, t: string) => durationLabel(r("x", "OTHER", "x", f, t));
    expect(l("2027-02-01", "2027-03-27")).toBe("8W");
    expect(l("2027-03-29", "2027-03-31")).toBe("3D");
    expect(l("2027-04-01", "2027-05-15")).toBe("6W,3D");
    expect(l("2027-05-17", "2027-06-05")).toBe("3W");
    expect(l("2027-06-07", "2027-06-16")).toBe("1W,3D");
    expect(l("2027-06-21", "2027-06-26")).toBe("1W");
    expect(l("2027-06-28", "2027-07-10")).toBe("2W");
  });
  it("shows days for a span under a week, weeks otherwise", () => {
    expect(durationLabel(r("x", "OTHER", "x", "2026-07-01", "2026-07-04"))).toBe("4D");
    expect(durationLabel(r("x", "OTHER", "x", "2026-07-01", "2026-07-01"))).toBe("1D");
    expect(durationLabel(r("x", "OTHER", "x", "2026-07-01", "2026-07-07"))).toBe("1W");
    expect(durationLabel(r("x", "OTHER", "x", "2026-07-20", "2026-09-12"))).toBe("8W");
    expect(durationLabel(r("x", "OTHER", "x", "2026-07-01", "2026-07-04", 2))).toBe("2W");
    expect(durationLabel(r("x", "OTHER", "x", "2026-07-01", ""))).toBe("");
  });
});

describe("mapping to the four semester dates", () => {
  it("suggests Instruction From, last Mid To, End Exam To", () => {
    const r3 = resolveSemester({ semester: 3, rows: s3, map: suggestMap(s3) });
    expect(r3).toEqual({ ok: true, dates: { semester: 3, start: "2026-07-20", classWorkStart: "2026-07-20", classWorkEnd: "2026-11-21", end: "2026-12-12" } });
  });
  it("asks for a start and an end", () => {
    expect(resolveSemester({ semester: 3, rows: s3, map: {} }).ok).toBe(false);
  });
  it("refuses dates out of order", () => {
    const m = { ...suggestMap(s3), classWorkEnd: { rowId: "i", edge: "from" as const } }; // class work ends after the semester
    expect(resolveSemester({ semester: 3, rows: s3, map: m }).ok).toBe(false);
  });
  it("a typed date can stand in for a row", () => {
    const m = { ...suggestMap(s3), classWorkStart: { date: "2026-07-27" } };
    expect(resolveSemester({ semester: 3, rows: s3, map: m })).toMatchObject({ ok: true, dates: { classWorkStart: "2026-07-27" } });
  });
});

describe("checking a posted calendar", () => {
  it("accepts the printed calendar", () => { expect(cleanCalendar(body()).ok).toBe(true); });
  it("keeps the arranged row order and drops a typed duration equal to the worked-out one", () => {
    const c = cleanCalendar(body({ semesters: [{ semester: 3, rows: [{ ...s3[1], weeks: 1 }, s3[0]], map: {} }, { semester: 4, rows: s4, map: {} }] }));
    expect(c.ok && c.calendar.semesters[0].rows.map((x) => x.id)).toEqual(["b", "a"]);
    expect(c.ok && c.calendar.semesters[0].rows[0].weeks).toBeUndefined();
  });
  it("refuses a To before From, a missing From, a missing description, a bad date", () => {
    const withRow = (x: Record<string, unknown>) => body({ semesters: [{ semester: 3, rows: [{ ...s3[0], ...x }], map: {} }, { semester: 4, rows: s4, map: {} }] });
    expect(cleanCalendar(withRow({ to: "2026-07-01" })).ok).toBe(false);
    expect(cleanCalendar(withRow({ from: "" })).ok).toBe(false);
    expect(cleanCalendar(withRow({ description: "  " })).ok).toBe(false);
    expect(cleanCalendar(withRow({ from: "2026-02-31" })).ok).toBe(false);
  });
  it("refuses dates far outside the academic year, allows an overlap between rows", () => {
    expect(cleanCalendar(body({ semesters: [{ semester: 3, rows: [{ ...s3[0], from: "2024-07-20" }], map: {} }, { semester: 4, rows: s4, map: {} }] })).ok).toBe(false);
    expect(cleanCalendar(body()).ok).toBe(true); // I Unit (to 12/09) overlaps I Mid (from 07/09)
  });
  it("refuses a mapping to a deleted row or a To date that is not there", () => {
    const sem = (map: object) => body({ semesters: [{ semester: 3, rows: s3, map }, { semester: 4, rows: s4, map: {} }] });
    expect(cleanCalendar(sem({ start: { rowId: "zzz", edge: "from" } })).ok).toBe(false);
    expect(cleanCalendar(sem({ end: { rowId: "i", edge: "to" } })).ok).toBe(false);
  });
  it("needs exactly the year's two semesters, unique row ids and at least one row", () => {
    expect(cleanCalendar(body({ year: 3 })).ok).toBe(false);
    expect(cleanCalendar(body({ semesters: [{ semester: 3, rows: s3, map: {} }, { semester: 4, rows: s3, map: {} }] })).ok).toBe(false);
    expect(cleanCalendar(body({ semesters: [{ semester: 3, rows: [], map: {} }, { semester: 4, rows: [], map: {} }] })).ok).toBe(false);
  });
  it("refuses an incomplete academic year or programme", () => {
    expect(cleanCalendar(body({ academicYear: "" })).ok).toBe(false);
    expect(cleanCalendar(body({ catalogId: "" })).ok).toBe(false);
  });
});

describe("template and comparison", () => {
  it("the standard rows follow the printed calendar", () => {
    expect(templateRows(3, 2, "B.Tech")).toHaveLength(9);
    expect(templateRows(4, 2, "B.Tech").at(-1)?.description).toBe("Commencement of Class Work for III B.Tech. – I Semester");
  });
  it("compares the calendar with the stored dates", () => {
    const d = { semester: 3, start: "2026-07-20", classWorkStart: "2026-07-20", classWorkEnd: "2026-11-21", end: "2026-12-12" };
    expect(compareWithStored(d, undefined)).toBe("NOT_SET");
    expect(compareWithStored(d, d)).toBe("SAME");
    expect(compareWithStored(d, { ...d, end: "2026-12-13" })).toBe("DIFFERS");
  });
});

describe("revised calendar", () => {
  const original = { catalogId: "btech", academicYear: "2026-27", year: 2 };
  // Mid 2 of semester 3 postponed by a week.
  const moved = s3.map((x) => (x.id === "f" ? { ...x, from: "2026-11-23", to: "2026-11-28" } : x));
  const revisedBody = (over: Record<string, unknown> = {}) => body({ semesters: [{ semester: 3, rows: moved, map: suggestMap(moved) }, { semester: 4, rows: s4, map: suggestMap(s4) }], reason: "Mid 2 postponed", ...over });

  it("reads a revised calendar with its reason", () => {
    const res = cleanRevision(revisedBody(), original);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.revision.reason).toBe("Mid 2 postponed");
      expect(res.revision.semesters[0].rows.find((x) => x.id === "f")?.from).toBe("2026-11-23");
    }
  });
  it("needs a reason", () => {
    const res = cleanRevision(revisedBody({ reason: "  " }), original);
    expect(res.ok).toBe(false);
  });
  it("is refused for another programme, academic year or year", () => {
    expect(cleanRevision(revisedBody(), { ...original, year: 3 }).ok).toBe(false);
    expect(cleanRevision(revisedBody(), { ...original, academicYear: "2027-28" }).ok).toBe(false);
    expect(cleanRevision(revisedBody(), { ...original, catalogId: "mba" }).ok).toBe(false);
  });
  it("applies the same date rules as the original", () => {
    const bad = moved.map((x) => (x.id === "f" ? { ...x, to: "2026-11-01" } : x));
    expect(cleanRevision(revisedBody({ semesters: [{ semester: 3, rows: bad, map: {} }, { semester: 4, rows: s4, map: {} }] }), original).ok).toBe(false);
  });
  it("shows the revised calendar to a reader who must see only the current one, and the original when there is none", () => {
    const base = { semesters: [{ semester: 3, rows: s3, map: {} }, { semester: 4, rows: s4, map: {} }], refNo: "ORIG", issuedOn: "2026-06-30" };
    const plain = effectiveCalendar(base);
    expect(plain.revised).toBe(false);
    expect(plain.semesters).toBe(base.semesters);
    const rev = { semesters: [{ semester: 3, rows: moved, map: {} }, { semester: 4, rows: s4, map: {} }], refNo: "REV", issuedOn: "2026-12-01", reason: "Mid 2 postponed" };
    const eff = effectiveCalendar({ ...base, revision: rev });
    expect(eff.revised).toBe(true);
    expect(eff.refNo).toBe("REV");
    expect(eff.semesters[0].rows.find((x) => x.id === "f")?.from).toBe("2026-11-23");
    // the original object is untouched
    expect(base.semesters[0].rows.find((x) => x.id === "f")?.from).toBe("2026-11-16");
    expect("revision" in eff).toBe(false);
  });
});

describe("headings and saved commencement rows", () => {
  it("shortens the programme and puts a dash before the semester", () => {
    expect(semesterHeading({ year: 3, programme: "Bachelor of Technology", batch: "2024" }, 5)).toBe("III B.Tech. – I Semester (2024 Admitted Batch)");
    expect(semesterHeading({ year: 3, programme: "B.Tech", batch: "2024" }, 6)).toBe("III B.Tech. – II Semester (2024 Admitted Batch)");
  });
  it("shows a saved commencement row in today's wording", () => {
    expect(displayDescription("Commencement of IV Bachelor of Technology I Sem Class Work")).toBe("Commencement of Class Work for IV B.Tech. – I Semester");
    expect(displayDescription("Commencement of II Semester Class Work")).toBe("Commencement of II Semester Class Work");
  });
});
