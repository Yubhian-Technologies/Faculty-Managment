// The College Office's monthly attendance sheet for College and Admin faculty and Admin supporting staff: one row per person, one
// column per date. Shared by the page (template download, file reading) and the server (lib/faculty/monthlyUpload.ts).
import { dmy } from "@/lib/utils";

export const MONTHLY_CODES: { code: string; meaning: string }[] = [
  { code: "P", meaning: "Present (a blank cell on a working day is also Present)" },
  { code: "A", meaning: "Absent (without leave)" },
  { code: "HD", meaning: "Half day present, half day absent" },
  { code: "CL", meaning: "Casual Leave, full day" },
  { code: "SL", meaning: "Sick Leave, full day" },
  { code: "SCL", meaning: "Special Casual Leave, full day" },
  { code: "EL", meaning: "Earned Leave, full day" },
  { code: "OD", meaning: "On Duty, full day" },
  { code: "CL/2", meaning: "Half day Casual Leave (SL/2, SCL/2, EL/2 and OD/2 work the same way)" },
  { code: "H", meaning: "Sunday or holiday (pre-filled; nothing is recorded)" },
];

export type MonthlyLeaveCode = "CL" | "SL" | "SCL" | "EL" | "OD";
export type DayMark =
  | { kind: "PRESENT" } | { kind: "ABSENT" } | { kind: "HALF_DAY" }
  | { kind: "LEAVE"; code: MonthlyLeaveCode; half: boolean };

/** null = not a code. A blank cell is Present. */
export function parseDayMark(raw: string | undefined | null): DayMark | "OFF" | null {
  const v = String(raw ?? "").trim().toUpperCase().replace(/\s+/g, "");
  if (v === "" || v === "P") return { kind: "PRESENT" };
  if (v === "A") return { kind: "ABSENT" };
  if (v === "HD") return { kind: "HALF_DAY" };
  if (v === "H") return "OFF";
  const m = /^(CL|SL|SCL|EL|OD)(\/2)?$/.exec(v);
  return m ? { kind: "LEAVE", code: m[1] as MonthlyLeaveCode, half: !!m[2] } : null;
}

export const isMonthKey = (v: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

/** Every date of the month as "YYYY-MM-DD". */
export function monthDates(month: string): string[] {
  const [y, m] = month.split("-").map(Number);
  return Array.from({ length: new Date(y, m, 0).getDate() }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
}

export const SHEET_FIXED_HEADERS = ["Employee ID", "Name", "Department", "Staff Type", "Staff Group"] as const;

export interface SheetPerson {
  /** Supporting staff with no Employee ID are listed by their Mobile No. */
  employeeId: string; name: string; department: string; groupLabel: string;
  staffType: "Faculty" | "Supporting Staff";
  /** Sundays, holidays and days before the joining date: pre-filled with H. */
  offDates: string[];
}

export function monthlySheetRows(month: string, people: SheetPerson[]): string[][] {
  const dates = monthDates(month);
  return [
    [...SHEET_FIXED_HEADERS, ...dates.map(dmy)],
    ...people.map((p) => {
      const off = new Set(p.offDates);
      return [p.employeeId, p.name, p.department, p.staffType, p.groupLabel, ...dates.map((d) => (off.has(d) ? "H" : ""))];
    }),
  ];
}

export interface UploadRow { row: number; employeeId: string; days: Record<string, string> }

/** The file's rows (header first) back into one entry per person. Throws when it is not this month's sheet. */
export function readMonthlySheet(month: string, rows: string[][]): UploadRow[] {
  const header = (rows[0] ?? []).map((h) => String(h ?? "").trim());
  const idAt = header.findIndex((h) => h.toLowerCase() === "employee id");
  if (idAt < 0) throw new Error("Unable to read the file. It has no Employee ID column.");
  const columnOf = new Map(monthDates(month).map((d) => [dmy(d), d]));
  const dateColumns = header.map((h, i) => [i, columnOf.get(h)] as const).filter((c): c is readonly [number, string] => !!c[1]);
  if (dateColumns.length === 0) throw new Error("The file's dates are not in the selected month. Download the sheet for that month.");
  return rows.slice(1).flatMap((r, i) => {
    const employeeId = String(r[idAt] ?? "").trim();
    if (!employeeId) return [];
    return [{ row: i + 2, employeeId, days: Object.fromEntries(dateColumns.map(([at, date]) => [date, String(r[at] ?? "").trim()])) }];
  });
}
