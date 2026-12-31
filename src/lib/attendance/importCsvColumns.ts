// CSV column definitions for bulk-backfilling old attendance history - see
// api/college/attendance/import/route.ts. One row = one person's status for
// one past date. Deliberately narrow (no Name/Department columns): the
// importer's own scope (their department/unit, or the whole college for
// Principal/VP) already determines who a row can apply to, so only the
// Employee ID is needed to resolve it.

export interface AttendanceImportCsvColumn {
  key: string;
  label: string;
  required: boolean;
  sample: string;
  aliases?: string[];
}

export const ATTENDANCE_IMPORT_COLUMNS: AttendanceImportCsvColumn[] = [
  { key: "employeeId", label: "Employee ID", required: true, sample: "EMP1023", aliases: ["Emp ID", "Employee Code"] },
  { key: "date", label: "Date (YYYY-MM-DD)", required: true, sample: "2025-03-15", aliases: ["Date"] },
  { key: "status", label: "Status", required: true, sample: "Present", aliases: ["Attendance", "Attendance Status"] },
  { key: "checkIn", label: "Check In (HH:MM)", required: false, sample: "09:00", aliases: ["Check In"] },
  { key: "checkOut", label: "Check Out (HH:MM)", required: false, sample: "17:00", aliases: ["Check Out"] },
  { key: "remarks", label: "Remarks", required: false, sample: "" },
];

export const ATTENDANCE_IMPORT_HINTS = [
  { label: "Employee ID", text: "Use the ID on the person's staff account; capital or small letters both work. Rows for people outside your department, unit or college access are rejected." },
  { label: "Date", text: "Past dates only, written as YYYY-MM-DD (for example, 2025-03-15)." },
  { label: "Status", text: "Present, Absent, Half Day, On Leave, On Duty or Holiday. Codes such as PRESENT also work." },
  { label: "Check In / Check Out", text: "Optional, in 24-hour HH:MM. Leave blank if no time was recorded, such as for Absent, Holiday or On Leave." },
  { label: "Existing Records", text: "A date that already has attendance for that person is skipped, never overwritten." },
];
