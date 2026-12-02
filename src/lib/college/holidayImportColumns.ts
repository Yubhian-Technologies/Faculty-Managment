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
  "Hostellers Outing is optional: Yes or No - are hostellers permitted to go out on that day. Blank leaves it unstated.",
];
