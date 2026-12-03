// CSV column definitions for College Office's bulk Holiday import - a
// simpler alternative to adding each one through the Add Holiday dialog when
// there's a whole academic calendar to enter at once. See
// api/college/holidays/import/route.ts.

import { dmyTextToIso } from "@/lib/utils/dateField";

export interface HolidayImportCsvColumn {
  key: string;
  label: string;
  required: boolean;
  sample: string;
  aliases?: string[];
}

export const HOLIDAY_IMPORT_COLUMNS: HolidayImportCsvColumn[] = [
  { key: "sno", label: "S.No", required: false, sample: "1", aliases: ["Sno", "S No", "Serial No", "Serial Number"] },
  { key: "occasion", label: "Occasion", required: true, sample: "Independence Day", aliases: ["Holiday", "Name", "Event"] },
  { key: "date", label: "Date (DD/MM/YYYY)", required: true, sample: "15/08/2026", aliases: ["Date"] },
  { key: "type", label: "Type", required: false, sample: "National", aliases: ["Holiday Type"] },
  { key: "holidayKind", label: "General / Special", required: false, sample: "General", aliases: ["General Or Special", "Holiday Kind", "Special Holiday"] },
  { key: "years", label: "Years", required: false, sample: "", aliases: ["Year", "Years Of Study"] },
  { key: "departments", label: "Branches", required: false, sample: "", aliases: ["Branch", "Departments", "Department"] },
  { key: "hostelersOutingAllowed", label: "Hostellers Outing", required: false, sample: "No", aliases: ["Hostelers Outing", "Hostellers Permitted", "Hostelers Permitted", "Outing"] },
];

/**
 * Date column -> "YYYY-MM-DD", or "" when it isn't a real date. Day first: DD/MM/YYYY, separators / - . or space,
 * day / month may be one digit ("5/8/2026"). YYYY-MM-DD is still read - Excel date cells arrive in that form.
 */
export function parseHolidayDate(raw: string | undefined): string {
  const t = (raw ?? "").trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  const dmy = /^(\d{1,2})[/\-.\s]+(\d{1,2})[/\-.\s]+(\d{4})$/.exec(t);
  if (!iso && !dmy) return "";
  const [y, m, d] = iso ? [iso[1], iso[2], iso[3]] : [dmy![3], dmy![2], dmy![1]];
  return dmyTextToIso(`${d.padStart(2, "0")}/${m.padStart(2, "0")}/${y}`);
}

/** Years column: "I, III" or "1, 3" (comma / space separated) -> [1, 3]; null when a part isn't a year. Blank = []. */
export function parseYearsCell(raw: string | undefined): number[] | null {
  const roman: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8 };
  const parts = (raw ?? "").split(/[,;/\s]+/).map((p) => p.trim().toUpperCase()).filter(Boolean);
  const years: number[] = [];
  for (const p of parts) {
    const n = roman[p] ?? (/^\d+$/.test(p) ? Number(p) : NaN);
    if (!Number.isInteger(n) || n < 1 || n > 8) return null;
    years.push(n);
  }
  return years;
}

/** Branches column: "CSE, ECE" -> ["CSE", "ECE"] (checked against the college's departments by the route). */
export function parseBranchesCell(raw: string | undefined): string[] {
  return (raw ?? "").split(/[,;]+/).map((p) => p.trim()).filter(Boolean);
}

/** General / Special column. Blank = General; null = unrecognised. */
export function parseHolidayKind(raw: string | undefined): "GENERAL" | "SPECIAL" | null {
  const t = (raw ?? "").trim().toLowerCase().replace(/\s+holiday$/, "");
  if (!t || t === "general") return "GENERAL";
  if (t === "special") return "SPECIAL";
  return null;
}

/** Hostellers Outing column: yes / no. Blank = not stated (undefined); null = unrecognised. */
export function parseOutingFlag(raw: string | undefined): boolean | undefined | null {
  const t = (raw ?? "").trim().toLowerCase();
  if (!t) return undefined;
  if (["yes", "y", "true", "permitted", "allowed"].includes(t)) return true;
  if (["no", "n", "false", "not permitted", "not allowed"].includes(t)) return false;
  return null;
}

export const HOLIDAY_IMPORT_HINTS = [
  "S.No is optional - it's just for your own reference in the file and isn't stored.",
  "Occasion and Date are required for every row.",
  "Date must be in DD/MM/YYYY format (e.g. 15/08/2026).",
  "Type must be one of National, Regional, College, Restricted, Festival or Public Holiday (not case-sensitive) - leave blank to default to College.",
  "Every imported holiday is a regular holiday for faculty and students. Compensatory holidays, classwork suspensions and sem breaks are added on the Holidays page.",
  "General / Special is optional: General (the usual holidays) or Special (bandh, cyclone, classwork suspended ...). Blank = General.",
  "Years and Branches are optional: give a holiday to some years (e.g. \"I, III\") and / or branches (e.g. \"CSE, ECE\") only. Blank = the whole college. Faculty of the branches named get the day off too.",
  "Hostellers Outing is optional: Yes or No - are hostellers permitted to go out on that day. Blank leaves it unstated.",
];
