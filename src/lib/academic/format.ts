/**
 * Academic formatting helpers for Roman numeral notation and short course codes.
 * e.g., "I B.Tech - I Sem", "II B.Tech - I Sem - Sec A", "I Sem", "IV Year".
 */

export function toRoman(n: number | string | undefined | null): string {
  if (n == null || n === "") return "";
  const num = typeof n === "string" ? parseInt(n, 10) : n;
  if (isNaN(num) || num <= 0) return String(n);
  const romanMap: Record<number, string> = {
    1: "I",
    2: "II",
    3: "III",
    4: "IV",
    5: "V",
    6: "VI",
    7: "VII",
    8: "VIII",
    9: "IX",
    10: "X",
  };
  return romanMap[num] || String(num);
}

export function formatShortCourseName(courseName?: string | null, courseCode?: string | null): string {
  if (courseCode && courseCode.trim()) {
    const clean = courseCode.trim().toUpperCase();
    if (clean === "BTECH" || clean === "B.TECH") return "B.Tech";
    if (clean === "MTECH" || clean === "M.TECH") return "M.Tech";
    if (clean === "MBA") return "MBA";
    if (clean === "MCA") return "MCA";
    if (clean === "BPHARM" || clean === "B.PHARM") return "B.Pharm";
    if (clean === "PHARMD" || clean === "PHARM.D") return "Pharm.D";
    return courseCode.trim();
  }
  if (!courseName) return "";
  const name = courseName.trim();
  const lower = name.toLowerCase();
  if (lower.includes("bachelor of technology") || lower === "b.tech" || lower === "btech") return "B.Tech";
  if (lower.includes("master of technology") || lower === "m.tech" || lower === "mtech") return "M.Tech";
  if (lower.includes("bachelor of pharmacy") || lower === "b.pharm" || lower === "bpharm") return "B.Pharm";
  if (lower.includes("doctor of pharmacy") || lower === "pharm.d" || lower === "pharmd") return "Pharm.D";
  if (lower.includes("master of business administration") || lower === "mba") return "MBA";
  if (lower.includes("master of computer applications") || lower === "mca") return "MCA";
  return name;
}

export function formatAcademicShortNotation({
  year,
  courseName,
  courseCode,
  semester,
  sectionName,
}: {
  year?: number | null;
  courseName?: string | null;
  courseCode?: string | null;
  semester?: number | null;
  sectionName?: string | null;
}): string {
  const parts: string[] = [];
  const romanYear = year ? toRoman(year) : "";
  const shortCourse = formatShortCourseName(courseName, courseCode);

  if (romanYear && shortCourse) {
    parts.push(`${romanYear} ${shortCourse}`);
  } else if (romanYear) {
    parts.push(`${romanYear} Year`);
  } else if (shortCourse) {
    parts.push(shortCourse);
  }

  if (semester) {
    parts.push(`${toRoman(semester)} Sem`);
  }

  if (sectionName) {
    parts.push(`Sec ${sectionName}`);
  }

  return parts.join(" - ");
}

/**
 * A student's class the way the college writes it: "III B.Tech. I-Sem, CSE-A" - year in roman
 * numerals, the short course name, the semester within the year (odd = I, even = II; the stored
 * number may run across the course, 5 = III year I-Sem) and the section. Parts that are unknown
 * are left out ("III B.Tech., CSE-A" when no semester is running).
 */
export function formatStudentClass({
  year,
  courseName,
  courseCode,
  semester,
  sectionName,
}: {
  year?: number | null;
  courseName?: string | null;
  courseCode?: string | null;
  semester?: number | null;
  sectionName?: string | null;
}): string {
  const romanYear = year ? toRoman(year) : "";
  const course = formatShortCourseName(courseName, courseCode);
  let head = [romanYear, course].filter(Boolean).join(" ") || (romanYear ? `${romanYear} Year` : "");
  if (head && !head.endsWith(".")) head += ".";
  const sem = semester && semester > 0 ? `${semester % 2 === 1 ? "I" : "II"}-Sem` : "";
  const first = [head, sem].filter(Boolean).join(" ");
  const section = sectionName?.trim() ?? "";
  return [first, section].filter(Boolean).join(", ");
}

/** A course-year as the college writes it: "I B.Tech." (course known) or "I Year" (not). */
export function classYearLabel(year: number, courseName?: string | null): string {
  return courseName?.trim() ? formatStudentClass({ year, courseName }) : `${toRoman(year)} Year`;
}

/**
 * A semester number written the way the college actually says it: "2-1" for
 * the first semester of second year, rather than the flat "Semester 3" the
 * number itself is stored as.
 *
 * Semester numbers are stored running across the whole course (1..8 for a
 * four-year B.Tech), but nobody refers to them that way - a student is in
 * "3-2", not "Semester 6". Every semester picker in the app was rendering the
 * raw number.
 *
 * `semestersPerYear` is how many a year is split into. It defaults to 2
 * because that is what every caller assumes today; pass the real figure where
 * a course-year's own configuration (CourseYearTiming.semesters) is to hand,
 * so a college running three terms a year reads correctly.
 *
 * Returns "" for a non-positive or non-finite semester rather than inventing
 * a year, so a caller can fall back to its own placeholder.
 */
export function yearSemesterLabel(semester: number, semestersPerYear = 2): string {
  if (!Number.isFinite(semester) || semester < 1) return "";
  const perYear = Number.isFinite(semestersPerYear) && semestersPerYear >= 1 ? Math.floor(semestersPerYear) : 2;
  const year = Math.ceil(semester / perYear);
  const withinYear = semester - (year - 1) * perYear;
  return romanYearSem(year, withinYear);
}

/** "II-I": the year and the semester's position within it, both in Roman numerals (the way the college writes it). */
export function romanYearSem(year: number, positionInYear: number): string {
  return `${toRoman(year)}-${toRoman(positionInYear)}`;
}

/**
 * The one on-screen label for a stored semester number: "<year>-<position in the year>", e.g. "2-1".
 * Display only - the stored number is never changed. With the year known (the usual case) the position is read
 * from the number whichever way it is stored (1-2 within the year, or 3-4 across the course); with no year the
 * label falls back to yearSemesterLabel (year from the number alone).
 */
export function semLabel(semester: number | null | undefined, year?: number | null): string {
  const n = Number(semester);
  if (!Number.isFinite(n) || n < 1) return "";
  const y = Number(year);
  if (Number.isFinite(y) && y >= 1) return romanYearSem(y, ((n - 1) % 2) + 1);
  return yearSemesterLabel(n);
}

/**
 * A semester's label from the YEAR it belongs to and its position within that
 * year: "2-1" for the first semester of second year.
 *
 * Prefer this over yearSemesterLabel wherever the course-year's own semester
 * list is to hand, because the stored NUMBER cannot be trusted to mean the
 * same thing twice. Across the live colleges both conventions are in use:
 *
 *   year 2 -> semesters [1,2]   (numbered within the year)   - 12 course-years
 *   year 3 -> semesters [5,6]   (numbered across the course) -  2 course-years
 *
 * Dividing the number by a semesters-per-year figure is right for the second
 * and wrong for the first - it labelled second year's semesters "1-1" and
 * "1-2". Position is correct for both: [1,2] in year 2 and [3,4] in year 2
 * both read 2-1 and 2-2.
 *
 * Falls back to yearSemesterLabel when `semester` is not in the list at all,
 * so a stale pick still renders something rather than an empty label.
 */
export function yearSemesterLabelIn(year: number, semestersInYear: number[], semester: number): string {
  if (!Number.isFinite(year) || year < 1) return yearSemesterLabel(semester);
  const sorted = [...new Set(semestersInYear.filter((n) => Number.isFinite(n)))].sort((a, b) => a - b);
  const index = sorted.indexOf(semester);
  if (index < 0) return yearSemesterLabel(semester);
  return romanYearSem(year, index + 1);
}

/**
 * Display label for a semester when its parent YEAR is already known/selected.
 * When "2nd Year" is selected, showing "2-1" or "2-2" repeats the year "2".
 * This returns "Sem 1", "Sem 2" (or "Semester 1", "Semester 2") based on its position within that year.
 */
export function semesterInYearLabel(
  semestersInYear: number[],
  semester: number,
  options?: { format?: "full" | "short" | "number" }
): string {
  if (!Number.isFinite(semester) || semester < 1) return "";
  const sorted = [...new Set(semestersInYear.filter((n) => Number.isFinite(n)))].sort((a, b) => a - b);
  const index = sorted.indexOf(semester);
  const semNum = toRoman(index >= 0 ? index + 1 : semester);

  const fmt = options?.format ?? "short";
  if (fmt === "number") return semNum;
  if (fmt === "full") return `Semester ${semNum}`;
  return `Sem ${semNum}`;
}

// Filter dropdown labels - every Year and Semester filter uses these, so they read the same everywhere.

/** A Year filter option: "I Year". */
export function yearOptionLabel(year: number | string): string {
  return `${toRoman(year)} Year`;
}

/**
 * A Semester filter option where the Year is picked separately: "Semester I" (the year is not repeated).
 * Pass that year's semester numbers when to hand; without them the position is read from the number.
 */
export function semesterOptionLabel(semester: number, semestersInYear: number[] = []): string {
  const sorted = [...new Set(semestersInYear.filter((n) => Number.isFinite(n)))].sort((a, b) => a - b);
  const index = sorted.indexOf(semester);
  return `Semester ${toRoman(index >= 0 ? index + 1 : ((semester - 1) % 2) + 1)}`;
}

/** A Semester filter option in a list that spans years (no Year filter beside it): "II Year - Semester I". */
export function yearAndSemesterOptionLabel(semester: number, year?: number | null, semestersInYear: number[] = []): string {
  const y = year || Math.ceil(semester / 2);
  return `${yearOptionLabel(y)} - ${semesterOptionLabel(semester, semestersInYear)}`;
}
