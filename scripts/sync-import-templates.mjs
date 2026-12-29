import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "..");

/** Root Google Drive folder ("Import Templates") that mirrors all templates by module. */
export const DRIVE_ROOT_FOLDER_ID = "1U8S42f4qc_6YFI2OradBZqrECyr87DIK";

export const KNOWN_README_FILE_ID = "13mlua57IGKcGEHPtdl0josWPgSvV6MAl";

export const KNOWN_MODULE_FOLDER_IDS = {
  "01-Students": "1fC9bJ29mJNA8ZEUYbrAdAqUF6Z2bZZRW",
  "02-Faculty-and-Staff": "1e2wezmEhBHV_8ueVz7J65nZmHJIdw8oT",
  "03-Academics-and-Holidays": "1Ajysqel2DOxsbhtcUeUscGx5xYauScao",
  "04-Attendance-and-Leave": "1z2t55x3USpy5iak5GwT8e5UTMBRoNBa3",
  "05-Exams-and-Results": "1-Djbx5tbzBcQcRmmc-8ctwi3mpLcFC4q",
  "06-Fees-Scholarship-and-Payroll": "1JtvQyyuFUL3YyBPKa1kWjO8zYZFFd-g_",
  "07-Hostel-and-Library": "15xraNehPO74btGzVlJFJnKA5TnBqtR_F",
  "08-R-and-D-and-Hiring": "1ZCbkxhi5vcDPWAWxu9m_dh7P7SF5ooYZ",
};

export const MODULE_FOLDERS = Object.keys(KNOWN_MODULE_FOLDER_IDS);

/**
 * Canonical registry of every downloadable bulk-import template in the app.
 * Keep this in sync with README.md and run `npm run templates:sync` when adding or editing a template.
 */
export const TEMPLATE_SPECS = [
  // 01-Students
  {
    driveFolder: "01-Students",
    fileName: "student_roster_template.xlsx",
    sourceFiles: [
      "src/components/students/AddStudentsImport.tsx",
      "src/lib/students/rosterFields.ts",
    ],
  },
  {
    driveFolder: "01-Students",
    fileName: "import-regd-nos-template.csv",
    sourceFiles: ["src/components/students/RollNumberMappingImport.tsx"],
  },
  {
    driveFolder: "01-Students",
    fileName: "student_data_update_template.xlsx",
    sourceFiles: [
      "src/components/students/StudentDataUpdateImport.tsx",
      "src/lib/students/bulkUpdate.ts",
    ],
  },
  {
    driveFolder: "01-Students",
    fileName: "hosteller_check_template.csv",
    sourceFiles: ["src/components/students/HostellerCheckImport.tsx"],
  },

  // 02-Faculty-and-Staff
  {
    driveFolder: "02-Faculty-and-Staff",
    fileName: "faculty_import_template.xlsx",
    sourceFiles: [
      "src/app/(dashboard)/hod/faculty/import/page.tsx",
      "src/app/(dashboard)/principal/faculty/import/page.tsx",
      "src/lib/faculty/csvColumns.ts",
    ],
  },
  {
    driveFolder: "02-Faculty-and-Staff",
    fileName: "faculty_college_email_template.xlsx",
    sourceFiles: ["src/app/(dashboard)/college-office/faculty/college-email-import/page.tsx"],
  },
  {
    driveFolder: "02-Faculty-and-Staff",
    fileName: "supporting_staff_import_template.xlsx",
    sourceFiles: [
      "src/app/(dashboard)/hod/supporting-staff/import/page.tsx",
      "src/lib/supportingStaff/csvColumns.ts",
    ],
  },
  {
    driveFolder: "02-Faculty-and-Staff",
    fileName: "non_technical_staff_import_template.xlsx",
    sourceFiles: [
      "src/app/(dashboard)/college-office/non-technical-staff/import/page.tsx",
      "src/lib/supportingStaff/csvColumns.ts",
    ],
  },
  {
    driveFolder: "02-Faculty-and-Staff",
    fileName: "special_faculty_template.csv",
    sourceFiles: ["src/app/(dashboard)/principal/special-faculty/page.tsx"],
  },
  {
    driveFolder: "02-Faculty-and-Staff",
    fileName: "location_staff_import_template.csv",
    sourceFiles: [
      "src/app/(dashboard)/location-staff-admin/staff/import/page.tsx",
      "src/lib/location/staffCsvColumns.ts",
    ],
  },
  {
    driveFolder: "02-Faculty-and-Staff",
    fileName: "location_staff_import_template.xlsx",
    sourceFiles: [
      "src/app/(dashboard)/location-staff-admin/staff/import/page.tsx",
      "src/lib/location/staffCsvColumns.ts",
    ],
  },

  // 03-Academics-and-Holidays
  {
    driveFolder: "03-Academics-and-Holidays",
    fileName: "departments_import_template.csv",
    sourceFiles: [
      "src/app/(dashboard)/principal/departments/import/page.tsx",
      "src/lib/college/departmentsCsvColumns.ts",
    ],
  },
  {
    driveFolder: "03-Academics-and-Holidays",
    fileName: "subjects-import-template.csv",
    sourceFiles: [
      "src/components/academics/MasterSubjectImportDialog.tsx",
      "src/lib/subjects/masterImportColumns.ts",
    ],
  },
  {
    driveFolder: "03-Academics-and-Holidays",
    fileName: "academic-calendar-I-year-template.csv",
    sourceFiles: [
      "src/components/semester/CalendarImport.tsx",
      "src/lib/college/academicCalendarImport.ts",
      "src/lib/college/academicCalendar.ts",
    ],
  },
  {
    driveFolder: "03-Academics-and-Holidays",
    fileName: "holidays_import_template.csv",
    sourceFiles: [
      "src/app/(dashboard)/academics/holidays/import/page.tsx",
      "src/app/(dashboard)/college-office/holidays/import/page.tsx",
      "src/app/(dashboard)/principal/holiday-calendar/import/page.tsx",
      "src/lib/college/holidayImportColumns.ts",
    ],
  },

  // 04-Attendance-and-Leave
  {
    driveFolder: "04-Attendance-and-Leave",
    fileName: "faculty_monthly_attendance_template.xlsx",
    sourceFiles: [
      "src/app/(dashboard)/college-office/faculty-monthly-attendance/MonthImport.tsx",
      "src/lib/faculty/monthlyUploadSheet.ts",
    ],
  },
  {
    driveFolder: "04-Attendance-and-Leave",
    fileName: "attendance_import_template.csv",
    sourceFiles: [
      "src/components/attendance/AttendanceImportPage.tsx",
      "src/lib/attendance/importCsvColumns.ts",
    ],
  },
  {
    driveFolder: "04-Attendance-and-Leave",
    fileName: "past_student_attendance_template.xlsx",
    sourceFiles: [
      "src/app/(dashboard)/college-office/student-attendance-import/page.tsx",
      "src/app/(dashboard)/hod/student-attendance-import/page.tsx",
      "src/components/attendance/StudentAttendanceImport.tsx",
      "src/lib/studentAttendance/pastImportTemplate.ts",
    ],
  },
  {
    driveFolder: "04-Attendance-and-Leave",
    fileName: "leave_history_import_template.csv",
    sourceFiles: [
      "src/app/(dashboard)/college-office/leave-history/import/page.tsx",
      "src/lib/leave/importCsvColumns.ts",
    ],
  },
  {
    driveFolder: "04-Attendance-and-Leave",
    fileName: "leave_history_yearly_import_template.csv",
    sourceFiles: [
      "src/app/(dashboard)/college-office/leave-history/import/page.tsx",
      "src/lib/leave/yearlyImport.ts",
    ],
  },

  // 05-Exams-and-Results
  {
    driveFolder: "05-Exams-and-Results",
    fileName: "semester_results_template.xlsx",
    sourceFiles: [
      "src/app/(dashboard)/exam-cell/semester-results/import/page.tsx",
      "src/app/api/college/exam-results/batches/[id]/template/route.ts",
    ],
  },
  {
    driveFolder: "05-Exams-and-Results",
    fileName: "CIE-SUBJECT-SECTION-template.xlsx",
    sourceFiles: ["src/components/cea/CeaUploadPanel.tsx"],
  },
  {
    driveFolder: "05-Exams-and-Results",
    fileName: "MID1_SUBJECT_BRANCH_marks-template.xlsx",
    sourceFiles: [
      "src/components/exams/MidMarksUploadDialog.tsx",
      "src/lib/exams/midMarksUploadRows.ts",
    ],
  },
  {
    driveFolder: "05-Exams-and-Results",
    fileName: "internal-marks-template.xlsx",
    sourceFiles: ["src/components/exams/InternalMarksEntry.tsx"],
  },

  // 06-Fees-Scholarship-and-Payroll
  {
    driveFolder: "06-Fees-Scholarship-and-Payroll",
    fileName: "FR_NFR_Template.xlsx",
    sourceFiles: [
      "src/app/(dashboard)/scholarship/page.tsx",
      "src/components/fees/scholarshipExcel.ts",
    ],
  },
  {
    driveFolder: "06-Fees-Scholarship-and-Payroll",
    fileName: "Government_Receipt_Template.xlsx",
    sourceFiles: [
      "src/app/(dashboard)/scholarship/receipts/page.tsx",
      "src/components/fees/scholarshipExcel.ts",
    ],
  },
  {
    driveFolder: "06-Fees-Scholarship-and-Payroll",
    fileName: "pay_structures.xlsx",
    sourceFiles: ["src/components/payroll/PayImportDialog.tsx"],
  },
  {
    driveFolder: "06-Fees-Scholarship-and-Payroll",
    fileName: "tax_paid_so_far_template.xlsx",
    sourceFiles: [
      "src/components/payroll/IncomeTax.tsx",
      "src/lib/payroll/taxImport.ts",
    ],
  },
  {
    driveFolder: "06-Fees-Scholarship-and-Payroll",
    fileName: "Deductions_Monthly_template.xlsx",
    sourceFiles: ["src/components/payroll/MonthlyDeductionsDialog.tsx"],
  },
  {
    driveFolder: "06-Fees-Scholarship-and-Payroll",
    fileName: "salary_advances.xlsx",
    sourceFiles: ["src/components/payroll/SalaryAdvances.tsx"],
  },

  // 07-Hostel-and-Library
  {
    driveFolder: "07-Hostel-and-Library",
    fileName: "hostel_rooms_template.csv",
    sourceFiles: ["src/components/hostel/HostelBulkImport.tsx"],
  },
  {
    driveFolder: "07-Hostel-and-Library",
    fileName: "hostel_allotments_template.csv",
    sourceFiles: ["src/components/hostel/HostelBulkImport.tsx"],
  },
  {
    driveFolder: "07-Hostel-and-Library",
    fileName: "book-catalog-template.csv",
    sourceFiles: ["src/app/(dashboard)/library/books/import/page.tsx"],
  },

  // 08-R-and-D-and-Hiring
  {
    driveFolder: "08-R-and-D-and-Hiring",
    fileName: "research_publications_import_template.csv",
    sourceFiles: [
      "src/app/(dashboard)/r-and-d/publications/import/page.tsx",
      "src/lib/research/publicationsCsvColumns.ts",
    ],
  },
  {
    driveFolder: "08-R-and-D-and-Hiring",
    fileName: "candidate-import-template.xlsx",
    sourceFiles: [
      "src/components/hiring/CandidateImportDialog.tsx",
      "src/lib/hiring/candidateImport.ts",
    ],
  },
];

function quoteShellArg(arg) {
  if (/^[A-Za-z0-9_./:=+-]+$/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '\\"')}"`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runGdrive(args, retries = 4) {
  const cmd = `gdrive ${args.map(quoteShellArg).join(" ")}`;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const out = execSync(cmd, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      await sleep(850);
      return out.trim();
    } catch (err) {
      const stderr = String(err?.stderr ?? "");
      const stdout = String(err?.stdout ?? "");
      const msg = `${stderr}\n${stdout}\n${err?.message ?? ""}`;
      const isRateLimit =
        msg.includes("rateLimitExceeded") ||
        msg.includes("User rate limit exceeded") ||
        msg.includes("403");
      if (isRateLimit && attempt < retries) {
        const waitMs = (attempt + 1) * 20_000;
        console.warn(`Drive rate limit hit; retrying in ${waitMs / 1000}s...`);
        await sleep(waitMs);
        continue;
      }
      throw new Error(`gdrive command failed (${cmd}):\n${msg}`);
    }
  }
  return "";
}

async function listDriveChildren(folderId) {
  const raw = await runGdrive(["readonly", "ls", folderId, "--json"]);
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : (parsed.files ?? []);
}

async function ensureDriveFolder(name, parentId) {
  const raw = await runGdrive(["mutate", "mkdir", name, "--parent", parentId]);
  const match = raw.match(/\(ID:\s*([A-Za-z0-9_-]+)\)/);
  if (!match?.[1]) {
    throw new Error(`Failed to parse created Drive folder ID from: ${raw}`);
  }
  return match[1];
}

export async function generateAllTemplates(outDir) {
  const require = createRequire(path.join(REPO_ROOT, "package.json"));
  const ExcelJS = require("exceljs");
  const { createJiti } = require("jiti");
  const jiti = createJiti(REPO_ROOT, {
    alias: { "@": path.join(REPO_ROOT, "src") },
  });

  const { toCSV } = await jiti.import("./src/lib/utils/csv");
  const { ROSTER_FIELDS, ROSTER_SAMPLE_ROWS } = await jiti.import("./src/lib/students/rosterFields");
  const { BULK_UPDATE_FIELDS, bulkFieldLabel } = await jiti.import("./src/lib/students/bulkUpdate");
  const { getFacultyImportColumns, getFacultyImportSampleRows } = await jiti.import(
    "./src/lib/faculty/csvColumns"
  );
  const { getSupportingStaffColumns, getSupportingStaffSampleRows } = await jiti.import(
    "./src/lib/supportingStaff/csvColumns"
  );
  const {
    LOCATION_STAFF_CSV_COLUMNS,
    generateLocationStaffCsvTemplate,
    generateLocationStaffSampleRows,
  } = await jiti.import("./src/lib/location/staffCsvColumns");
  const { COLUMNS: DEPT_COLUMNS } = await jiti.import("./src/lib/college/departmentsCsvColumns");
  const { MASTER_IMPORT_COLUMNS } = await jiti.import("./src/lib/subjects/masterImportColumns");
  const { IMPORT_HEADERS: CAL_HEADERS } = await jiti.import("./src/lib/college/academicCalendarImport");
  const { templateRows: calendarTemplateRows } = await jiti.import("./src/lib/college/academicCalendar");
  const { HOLIDAY_IMPORT_COLUMNS } = await jiti.import("./src/lib/college/holidayImportColumns");
  const { ATTENDANCE_IMPORT_COLUMNS } = await jiti.import("./src/lib/attendance/importCsvColumns");
  const { buildPastAttendanceTemplate } = await jiti.import("./src/lib/studentAttendance/pastImportTemplate");
  const { LEAVE_IMPORT_COLUMNS } = await jiti.import("./src/lib/leave/importCsvColumns");
  const { monthlySheetRows, MONTHLY_CODES } = await jiti.import("./src/lib/faculty/monthlyUploadSheet");
  const { YEARLY_IMPORT_COLUMNS } = await jiti.import("./src/lib/leave/yearlyImport");
  const { FIXED_HEADERS: MID_FIXED_HEADERS } = await jiti.import("./src/lib/exams/midMarksUploadRows");
  const { TAX_IMPORT_HEADERS } = await jiti.import("./src/lib/payroll/taxImport");
  const { IMPORT_COLUMNS: PUB_COLUMNS } = await jiti.import("./src/lib/research/publicationsCsvColumns");
  const { CANDIDATE_IMPORT_HEADERS } = await jiti.import("./src/lib/hiring/candidateImport");

  const writeCsv = (relPath, rows) => {
    const full = path.join(outDir, relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, toCSV(rows.map((r) => r.map((c) => String(c ?? "")))), "utf8");
  };

  const writeRaw = (relPath, text) => {
    const full = path.join(outDir, relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text, "utf8");
  };

  const writeXlsx = async (relPath, build) => {
    const wb = new ExcelJS.Workbook();
    build(wb);
    const full = path.join(outDir, relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const buf = await wb.xlsx.writeBuffer();
    fs.writeFileSync(full, Buffer.from(buf));
  };

  // ── 01-Students ────────────────────────────────────────────────────────────
  {
    const PICKED = new Set(["course", "department", "secondaryDepartment", "year"]);
    const PASS = { key: "loginPassword", label: "Login Password (optional)", sample: "" };
    const cols = [...ROSTER_FIELDS.filter((c) => !PICKED.has(c.key)), PASS];
    const headers = cols.map((c) => c.label);
    const widths = headers.map((h) => ({ width: Math.min(Math.max(h.length + 2, 12), 40) }));
    await writeXlsx("01-Students/student_roster_template.xlsx", (wb) => {
      const t = wb.addWorksheet("Template");
      t.addRow(headers);
      t.addRow(cols.map((c) => c.sample));
      t.getRow(1).font = { bold: true };
      t.columns = widths;
      const s = wb.addWorksheet("Sample Data");
      s.addRow(headers);
      for (const row of ROSTER_SAMPLE_ROWS) s.addRow(cols.map((c) => row[c.key] ?? ""));
      s.getRow(1).font = { bold: true };
      s.columns = widths;
    });

    writeCsv("01-Students/import-regd-nos-template.csv", [
      ["Student Mobile No", "Regd. No", "Name"],
      ["9876543210", "22A91A0501", "Optional - only warns about a mismatch"],
    ]);

    const byKey = new Map(ROSTER_FIELDS.map((f) => [f.key, f]));
    const updHeaders = ["Regd. No", ...BULK_UPDATE_FIELDS.map(bulkFieldLabel)];
    await writeXlsx("01-Students/student_data_update_template.xlsx", (wb) => {
      const t = wb.addWorksheet("Template");
      t.addRow(updHeaders);
      t.getRow(1).font = { bold: true };
      t.columns = updHeaders.map((h) => ({
        width: Math.min(Math.max(h.length + 2, 16), 40),
        style: { numFmt: "@" },
      }));
      const help = wb.addWorksheet("Instructions");
      help.addRow(["Column", "What to enter"]);
      help.getRow(1).font = { bold: true };
      help.addRow([
        "Regd. No",
        "Required. The student's Regd. No exactly as already on their record (capital or small letters do not matter) - it finds the student and is never changed.",
      ]);
      for (const k of BULK_UPDATE_FIELDS) help.addRow([bulkFieldLabel(k), byKey.get(k)?.sample ?? ""]);
      help.addRow([]);
      help.addRow([
        "Leave a cell blank to leave that value alone - blanks never clear anything. Fill the Template sheet only.",
      ]);
      help.columns = [{ width: 36 }, { width: 100 }];
    });

    writeCsv("01-Students/hosteller_check_template.csv", [
      ["S No", "Register Number", "Hosteller (Yes/No)"],
      ["1", "", ""],
    ]);
  }

  // ── 02-Faculty-and-Staff ───────────────────────────────────────────────────
  {
    const desigs = [
      "Professor",
      "Associate Professor",
      "Assistant Professor",
      "Sr. Assistant Professor",
      "Lecturer",
    ];
    const honorifics = ["Dr.", "Mr.", "Ms.", "Mrs."];
    const fCols = getFacultyImportColumns(desigs, honorifics);
    const fHeaders = fCols.map((c) => c.label);
    const fWidths = fHeaders.map((h) => ({ width: Math.min(Math.max(h.length + 2, 12), 40) }));
    await writeXlsx("02-Faculty-and-Staff/faculty_import_template.xlsx", (wb) => {
      const t = wb.addWorksheet("Template");
      t.addRow(fHeaders);
      t.addRow(fCols.map((c) => c.sample));
      t.getRow(1).font = { bold: true };
      t.columns = fWidths;
      const s = wb.addWorksheet("Sample Data");
      s.addRow(fHeaders);
      for (const row of getFacultyImportSampleRows(desigs, honorifics)) {
        s.addRow(fCols.map((c) => row[c.key] ?? ""));
      }
      s.getRow(1).font = { bold: true };
      s.columns = fWidths;
    });

    await writeXlsx("02-Faculty-and-Staff/faculty_college_email_template.xlsx", (wb) => {
      const t = wb.addWorksheet("Template");
      t.addRow(["Employee ID", "New College Email"]);
      t.getRow(1).font = { bold: true };
      t.columns = [{ width: 18 }, { width: 34 }];
      const ex = wb.addWorksheet("Example (not imported)");
      ex.addRow(["Employee ID", "New College Email"]);
      ex.getRow(1).font = { bold: true };
      ex.addRow(["EMP0001", "first.last@yourcollege.edu"]);
      ex.addRow(["EMP0002", "another.name@yourcollege.edu"]);
      ex.columns = [{ width: 18 }, { width: 34 }];
    });

    for (const [kind, filename, sampleDesigs] of [
      [
        "supporting",
        "02-Faculty-and-Staff/supporting_staff_import_template.xlsx",
        ["Lab Assistant", "Programmer", "Technician", "System Admin", "Workshop Instructor"],
      ],
      [
        "non-technical",
        "02-Faculty-and-Staff/non_technical_staff_import_template.xlsx",
        ["Office Assistant", "Clerk", "Attender", "Accountant", "Receptionist"],
      ],
    ]) {
      const cols = getSupportingStaffColumns(kind, [...sampleDesigs]);
      const headers = cols.map((c) => c.label);
      const widths = headers.map((h) => ({ width: Math.min(Math.max(h.length + 2, 12), 40) }));
      await writeXlsx(filename, (wb) => {
        const t = wb.addWorksheet("Template");
        t.addRow(headers);
        t.addRow(cols.map((c) => c.sample));
        t.getRow(1).font = { bold: true };
        t.columns = widths;
        const s = wb.addWorksheet("Sample Data");
        s.addRow(headers);
        for (const row of getSupportingStaffSampleRows([...sampleDesigs])) {
          s.addRow(cols.map((c) => row[c.key] ?? ""));
        }
        s.getRow(1).font = { bold: true };
        s.columns = widths;
      });
    }

    writeCsv("02-Faculty-and-Staff/special_faculty_template.csv", [
      ["Name", "Email", "Password", "Department", "Employee ID", "Mobile No", "Designation"],
      ["Ravi Kumar", "ravi.coach@example.com", "Coach@1234", "Sports", "SP001", "9876543210", "Coach"],
    ]);

    const sampleDepts = [
      { name: "Maintenance", code: "MNT" },
      { name: "Transport", code: "TRN" },
      { name: "Security", code: "SEC" },
    ];
    const sampleShifts = [{ name: "General Shift", startTime: "09:00", endTime: "17:00" }];
    writeRaw(
      "02-Faculty-and-Staff/location_staff_import_template.csv",
      generateLocationStaffCsvTemplate(sampleDepts, sampleShifts)
    );

    await writeXlsx("02-Faculty-and-Staff/location_staff_import_template.xlsx", (wb) => {
      const headers = LOCATION_STAFF_CSV_COLUMNS.map((c) => c.label);
      const widths = headers.map((h) => ({ width: Math.max(h.length + 3, 14) }));
      const t = wb.addWorksheet("Staff Import Template");
      t.addRow(headers);
      t.addRow(LOCATION_STAFF_CSV_COLUMNS.map((c) => c.sample));
      t.getRow(1).font = { bold: true };
      t.columns = widths;
      const s = wb.addWorksheet("Sample Records");
      s.addRow(headers);
      for (const r of generateLocationStaffSampleRows(sampleDepts, sampleShifts)) {
        s.addRow(LOCATION_STAFF_CSV_COLUMNS.map((c) => r[c.key] || ""));
      }
      s.getRow(1).font = { bold: true };
      s.columns = widths;
      const ref = wb.addWorksheet("Departments & Shifts Reference");
      ref.addRow(["Available Departments", "Department Code", "Available Shifts", "Shift Timings"]);
      ref.getRow(1).font = { bold: true };
      for (let i = 0; i < sampleDepts.length; i++) {
        const d = sampleDepts[i];
        const sh = sampleShifts[i];
        ref.addRow([d.name, d.code, sh?.name ?? "", sh ? `${sh.startTime} - ${sh.endTime}` : ""]);
      }
    });
  }

  // ── 03-Academics-and-Holidays ──────────────────────────────────────────────
  {
    writeCsv("03-Academics-and-Holidays/departments_import_template.csv", [
      DEPT_COLUMNS.map((c) => c.label),
      DEPT_COLUMNS.map((c) => c.sample),
    ]);
    writeCsv("03-Academics-and-Holidays/subjects-import-template.csv", [
      MASTER_IMPORT_COLUMNS.map((c) => c.label),
      MASTER_IMPORT_COLUMNS.map((c) => c.sample),
    ]);
    writeCsv("03-Academics-and-Holidays/academic-calendar-I-year-template.csv", [
      [...CAL_HEADERS],
      ...calendarTemplateRows(1, 1, "B.Tech").map((r) => ["1", r.description, "", ""]),
      ...calendarTemplateRows(2, 1, "B.Tech").map((r) => ["2", r.description, "", ""]),
    ]);
    writeCsv("03-Academics-and-Holidays/holidays_import_template.csv", [
      HOLIDAY_IMPORT_COLUMNS.map((c) => c.label),
      HOLIDAY_IMPORT_COLUMNS.map((c) => c.sample),
    ]);
  }

  // ── 04-Attendance-and-Leave ────────────────────────────────────────────────
  {
    writeCsv("04-Attendance-and-Leave/attendance_import_template.csv", [
      ATTENDANCE_IMPORT_COLUMNS.map((c) => c.label),
      ATTENDANCE_IMPORT_COLUMNS.map((c) => c.sample),
    ]);
    {
      const wb = new ExcelJS.Workbook();
      wb.addWorksheet("Attendance").addRows(monthlySheetRows("2027-01", [
        { employeeId: "EMP001", name: "SAMPLE FACULTY", department: "COMPUTER SCIENCE AND ENGINEERING", staffType: "Faculty", groupLabel: "Faculty - College", offDates: ["2027-01-03"] },
      ]));
      wb.addWorksheet("Codes").addRows([["Code", "Meaning"], ...MONTHLY_CODES.map((c) => [c.code, c.meaning])]);
      const full = path.join(outDir, "04-Attendance-and-Leave/faculty_monthly_attendance_template.xlsx");
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, Buffer.from(await wb.xlsx.writeBuffer()));
    }
    {
      const wb = buildPastAttendanceTemplate(ExcelJS);
      const full = path.join(outDir, "04-Attendance-and-Leave/past_student_attendance_template.xlsx");
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, Buffer.from(await wb.xlsx.writeBuffer()));
    }
    writeCsv("04-Attendance-and-Leave/leave_history_import_template.csv", [
      LEAVE_IMPORT_COLUMNS.map((c) => c.label),
      LEAVE_IMPORT_COLUMNS.map((c) => c.sample),
    ]);
    writeCsv("04-Attendance-and-Leave/leave_history_yearly_import_template.csv", [
      YEARLY_IMPORT_COLUMNS.map((c) => c.label),
      YEARLY_IMPORT_COLUMNS.map((c) => c.sample),
    ]);
  }

  // ── 05-Exams-and-Results ───────────────────────────────────────────────────
  {
    await writeXlsx("05-Exams-and-Results/semester_results_template.xlsx", (wb) => {
      const sheet = wb.addWorksheet("Results");
      sheet.addRow(["Regd. No", "Subject Code", "Grade", "University SGPA"]);
      sheet.getRow(1).font = { bold: true };
      sheet.columns = [{ width: 16 }, { width: 16 }, { width: 10 }, { width: 16 }];
      sheet.addRow(["24A91A0501", "MA101", "A", "8.69"]);
      sheet.addRow(["24A91A0501", "CS101", "F", ""]);
      const help = wb.addWorksheet("How to fill");
      [
        "One row per student per subject: Regd. No, Subject Code and Grade - all three required.",
        "Subject Code may be the college's code (UGBS1T0523) or the university's code (R232101) once set under Academics > Subjects.",
        "Grade must be one of the grades in Result Rules (e.g. S, A, B ... F, AB).",
        "Zero-credit subjects (mandatory / audit courses) are Pass / Fail only: any grade given is a Pass, except a failing one (F, AB, MP, WH).",
        'University SGPA is optional ("-" if withheld).',
        "Delete any example rows before uploading.",
      ].forEach((t) => help.addRow([t]));
      help.getColumn(1).width = 110;
    });

    await writeXlsx("05-Exams-and-Results/CIE-SUBJECT-SECTION-template.xlsx", (wb) => {
      const ws = wb.addWorksheet("CIE Marks");
      ws.addRow(["Regd. No", "Name", "Unit 1 (/10)", "Unit 2 (/10)", "Unit 3 (/10)", "Unit 4 (/10)", "Unit 5 (/10)"]);
      ws.addRow(["Date Held (DD/MM/YYYY)", "", "15/08/2026", "28/08/2026", "With Mid", "10/10/2026", "With Mid"]);
      ws.addRow(["24A91A0501", "Sample Student", "", "", "", "", ""]);
      ws.getRow(1).font = { bold: true };
      ws.getRow(2).font = { italic: true };
      ws.getColumn(1).width = 18;
      ws.getColumn(2).width = 32;
      for (let i = 3; i <= 7; i++) ws.getColumn(i).width = 22;
      ws.getColumn(1).numFmt = "@";
      ws.views = [{ state: "frozen", xSplit: 2, ySplit: 2 }];
    });

    await writeXlsx("05-Exams-and-Results/MID1_SUBJECT_BRANCH_marks-template.xlsx", (wb) => {
      const ws = wb.addWorksheet("Mid-1");
      const labels = ["Q1", "Q2", "Q3", "Q4", "Q5"];
      ws.addRow([...MID_FIXED_HEADERS, ...labels]).font = { bold: true };
      ws.addRow(["Max Marks", "", "", "", 5, 5, 5, 5, 5]).font = { bold: true };
      ws.addRow(["Paper Max", 25]).font = { bold: true };
      ws.addRow(["24A91A0501", "Sample Student", "A", "", "", "", "", "", ""]);
      ws.columns = [{ width: 16 }, { width: 30 }, { width: 10 }, { width: 9 }, ...labels.map(() => ({ width: 8 }))];
      ws.views = [{ state: "frozen", ySplit: 3, xSplit: 2 }];
    });

    await writeXlsx("05-Exams-and-Results/internal-marks-template.xlsx", (wb) => {
      const ws = wb.addWorksheet("Marks");
      ws.addRow(["Regd. No", "Name", "Mid-1 (/30)", "Assignment (/5)", "Internal Total (/35)"]).font = { bold: true };
      ws.addRow(["24A91A0501", "Sample Student", "", "", ""]);
      ws.columns = [{ width: 16 }, { width: 30 }, { width: 16 }, { width: 18 }, { width: 22 }];
      ws.views = [{ state: "frozen", ySplit: 1, xSplit: 2 }];
    });
  }

  // ── 06-Fees-Scholarship-and-Payroll ────────────────────────────────────────
  {
    await writeXlsx("06-Fees-Scholarship-and-Payroll/FR_NFR_Template.xlsx", (wb) => {
      const ws = wb.addWorksheet("Sheet1");
      ws.addRow(["Regd. No", "FR / NFR"]).font = { bold: true };
      ws.addRow(["26BV1A0501", "FR"]);
      ws.columns.forEach((c) => {
        c.width = 20;
      });
    });
    await writeXlsx("06-Fees-Scholarship-and-Payroll/Government_Receipt_Template.xlsx", (wb) => {
      const ws = wb.addWorksheet("Sheet1");
      ws.addRow(["Regd. No", "Amount", "Instalment"]).font = { bold: true };
      ws.addRow(["26BV1A0501", 45000, 1]);
      ws.columns.forEach((c) => {
        c.width = 20;
      });
    });
    await writeXlsx("06-Fees-Scholarship-and-Payroll/pay_structures.xlsx", (wb) => {
      const headers = ["Employee ID", "Name", "Basic", "DA", "HRA", "Special Allowance", "PF", "PT"];
      const ws = wb.addWorksheet("Pay");
      ws.addRow(headers);
      ws.getRow(1).font = { bold: true };
      ws.addRow(["EMP1023", "Sample Employee", 40000, 0, 16000, 4000, "Y", "Y"]);
      ws.columns = headers.map((h, i) => ({ width: i === 1 ? 32 : Math.max(h.length + 4, 12) }));
      const help = wb.addWorksheet("Instructions");
      [
        ["Column", "What to enter"],
        ["Employee ID", "Required. Identifies the person and must match their faculty or staff record."],
        ["Earning columns", "Fixed monthly amount in whole rupees (the full-month figure, not the earned one). Blank = 0."],
        ["Deduction columns", "Y if it applies, N if not (e.g. no PF). Blank = Y."],
        [],
        ["Name is for reading only. A person left out of the file keeps their pay."],
      ].forEach((r) => help.addRow(r));
      help.columns = [{ width: 22 }, { width: 100 }];
    });
    await writeXlsx("06-Fees-Scholarship-and-Payroll/tax_paid_so_far_template.xlsx", (wb) => {
      const ws = wb.addWorksheet("Paid so far");
      ws.addRow([...TAX_IMPORT_HEADERS]).font = { bold: true };
      ws.addRow(["EMP1023", "Sample Employee", "New", "", "", "", "", "", "", ""]);
      ws.columns = TAX_IMPORT_HEADERS.map((h, i) => ({
        width: i === 1 ? 30 : Math.max(h.length + 4, 13),
      }));
      const help = wb.addWorksheet("Instructions");
      [
        ["Column", "What to enter"],
        ["Regime", "New or Old."],
        ["Paid up to", "Last month paid outside the app, e.g. Oct 2026."],
        ["Gross paid", "Salary paid from April up to that month."],
        ["Basic paid / HRA paid", "Only needed for the old regime's HRA exemption."],
        ["TDS / PF / PT deducted", "What was deducted from April up to that month."],
        [],
        ["Leave a person out, or their row blank under the amounts, if nothing was paid outside the app."],
      ].forEach((r) => help.addRow(r));
      help.columns = [{ width: 24 }, { width: 90 }];
    });
    await writeXlsx("06-Fees-Scholarship-and-Payroll/Deductions_Monthly_template.xlsx", (wb) => {
      const headers = ["Employee ID", "Name", "Canteen", "Transport", "Other Deduction"];
      const ws = wb.addWorksheet("Month");
      ws.addRow(headers);
      ws.getRow(1).font = { bold: true };
      ws.addRow(["EMP1023", "Sample Employee", 0, 0, 0]);
      ws.columns = headers.map((h, i) => ({ width: i === 1 ? 32 : Math.max(h.length + 4, 12) }));
    });
    await writeXlsx("06-Fees-Scholarship-and-Payroll/salary_advances.xlsx", (wb) => {
      const HEADERS = [
        "Employee ID",
        "Name",
        "Advance amount",
        "Recovered so far",
        "Monthly recovery",
        "Monthly %",
        "First month",
        "Note",
      ];
      const ws = wb.addWorksheet("Advances");
      ws.addRow(HEADERS).font = { bold: true };
      ws.columns = HEADERS.map((h) => ({ width: Math.max(h.length + 4, 14), style: { numFmt: "@" } }));
      const help = wb.addWorksheet("Instructions");
      [
        ["Column", "What to enter"],
        ["Employee ID", "Required. Identifies the person."],
        ["Advance amount", "The full advance given."],
        ["Recovered so far", "What was already recovered before payroll moved into the app (blank = 0)."],
        ["Monthly recovery", "Rupees a month. Or leave it blank and give Monthly % instead."],
        ["Monthly %", "% of the advance a month (decimals allowed)."],
        ["First month", "First month to recover in the app, e.g. Nov 2026."],
        ["Note", "Optional."],
        [],
        [
          "Example",
          "20,000 given, 6,667 already recovered, 6,667 a month from Nov 2026 -> Advance amount 20000, Recovered so far 6667, Monthly recovery 6667, First month Nov 2026.",
        ],
      ].forEach((r) => help.addRow(r));
      help.columns = [{ width: 18 }, { width: 90 }];
    });
  }

  // ── 07-Hostel-and-Library ──────────────────────────────────────────────────
  {
    writeCsv("07-Hostel-and-Library/hostel_rooms_template.csv", [
      ["Block Code", "Floor", "Room No", "AC (Yes/No)", "Beds"],
      ["A", "0", "G01", "No", "4"],
      ["A", "1", "101", "Yes", "2"],
    ]);
    writeCsv("07-Hostel-and-Library/hostel_allotments_template.csv", [
      ["College", "Register Number", "Block", "Room No", "Bed No"],
      ["", "24A91A0501", "A", "G01", "1"],
    ]);
    writeCsv("07-Hostel-and-Library/book-catalog-template.csv", [
      ["Title", "Author", "ISBN", "Total Copies", "Category", "Publisher"],
      ["Introduction to Algorithms", "Thomas H. Cormen", "9780262046305", "3", "Computer Science", "MIT Press"],
    ]);
  }

  // ── 08-R-and-D-and-Hiring ──────────────────────────────────────────────────
  {
    writeCsv("08-R-and-D-and-Hiring/research_publications_import_template.csv", [
      PUB_COLUMNS.map((c) => c.label),
      PUB_COLUMNS.map((c) => c.sample),
    ]);
    await writeXlsx("08-R-and-D-and-Hiring/candidate-import-template.xlsx", (wb) => {
      const sheet = wb.addWorksheet("Candidates");
      sheet.addRow([...CANDIDATE_IMPORT_HEADERS]).font = { bold: true };
      CANDIDATE_IMPORT_HEADERS.forEach((h, i) => {
        sheet.getColumn(i + 1).width = h === "Address" ? 40 : 22;
      });
      const help = wb.addWorksheet("How to Fill");
      [
        ["Column", "What to enter"],
        ["Name", "Required. The candidate's full name."],
        ["Email", "Required."],
        ["Mobile", "Required. 10 digits starting 6-9 (+91 or a leading 0 is dropped)."],
        ["Source", "Walk-in, Advertisement, Referral or Careers Page. Blank = Advertisement."],
        ["Referred By", "Only for Referral: who referred them."],
        ["Address", "Optional."],
        [],
        ["Example (do not copy into the Candidates sheet)"],
        ["Ravi Kumar", "ravi.kumar@example.com", "9848012345", "Referral", "Dr. P. Rao", "Bhimavaram"],
      ].forEach((r) => help.addRow(r));
      help.getRow(1).font = { bold: true };
      help.getColumn(1).width = 26;
      help.getColumn(2).width = 60;
    });
  }
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const updateExisting = args.includes("--update");
  const noReadme = args.includes("--no-readme");
  const onlyArg = args.find((a) => a.startsWith("--only="))?.slice("--only=".length) ?? "";

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "fms-import-templates-"));
  try {
    await generateAllTemplates(tempDir);

    const missing = [];
    for (const spec of TEMPLATE_SPECS) {
      const filePath = path.join(tempDir, spec.driveFolder, spec.fileName);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).size === 0) {
        missing.push(`${spec.driveFolder}/${spec.fileName}`);
      }
    }
    if (missing.length > 0) {
      throw new Error(`Missing or empty generated templates:\n${missing.join("\n")}`);
    }

    const readmePath = path.join(REPO_ROOT, "README.md");
    if (!fs.existsSync(readmePath)) {
      throw new Error("README.md not found in repository root");
    }

    if (dryRun) {
      console.log(
        `Verified ${TEMPLATE_SPECS.length} import templates across ${MODULE_FOLDERS.length} modules cleanly (--dry-run).`
      );
      return;
    }

    const selectedSpecs = onlyArg
      ? TEMPLATE_SPECS.filter(
          (s) =>
            s.fileName.toLowerCase().includes(onlyArg.toLowerCase()) ||
            s.driveFolder.toLowerCase().includes(onlyArg.toLowerCase())
        )
      : TEMPLATE_SPECS;

    const syncReadme =
      !noReadme && (!onlyArg || "readme.md".includes(onlyArg.toLowerCase()));

    if (selectedSpecs.length === 0 && !syncReadme) {
      console.log(`No templates matched --only=${onlyArg}`);
      return;
    }

    const touchedFolders = [...new Set(selectedSpecs.map((s) => s.driveFolder))];
    const folderMap = new Map(Object.entries(KNOWN_MODULE_FOLDER_IDS));
    const needsRootLookup =
      touchedFolders.some((f) => !folderMap.has(f)) ||
      (syncReadme && !KNOWN_README_FILE_ID);

    let rootChildren = [];
    if (needsRootLookup) {
      rootChildren = await listDriveChildren(DRIVE_ROOT_FOLDER_ID);
      for (const f of rootChildren) {
        if (f.mimeType === "application/vnd.google-apps.folder") {
          folderMap.set(f.name, f.id);
        }
      }
    }

    const folderFilesCache = new Map();

    for (const folderName of touchedFolders) {
      let folderId = folderMap.get(folderName);
      if (!folderId) {
        folderId = await ensureDriveFolder(folderName, DRIVE_ROOT_FOLDER_ID);
        folderMap.set(folderName, folderId);
        console.log(`CREATED FOLDER: ${folderName} (${folderId})`);
      }
      const existing = await listDriveChildren(folderId);
      folderFilesCache.set(
        folderName,
        new Map(existing.map((f) => [f.name, f.id]))
      );
    }

    let uploaded = 0;
    let updated = 0;
    let skipped = 0;

    for (const spec of selectedSpecs) {
      const folderId = folderMap.get(spec.driveFolder);
      const existingMap = folderFilesCache.get(spec.driveFolder);
      const localFile = path.join(tempDir, spec.driveFolder, spec.fileName);
      const existingFileId = existingMap.get(spec.fileName);

      if (!existingFileId) {
        await runGdrive(["mutate", "upload", localFile, "--parent", folderId]);
        console.log(`UPLOADED: ${spec.driveFolder}/${spec.fileName}`);
        uploaded++;
      } else if (updateExisting) {
        await runGdrive(["mutate", "update", existingFileId, localFile]);
        console.log(`UPDATED:  ${spec.driveFolder}/${spec.fileName}`);
        updated++;
      } else {
        skipped++;
      }
    }

    if (syncReadme) {
      const existingReadmeId =
        KNOWN_README_FILE_ID ||
        rootChildren.find((f) => f.name === "README.md")?.id;
      if (!existingReadmeId) {
        await runGdrive(["mutate", "upload", readmePath, "--parent", DRIVE_ROOT_FOLDER_ID]);
        console.log("UPLOADED: README.md");
        uploaded++;
      } else {
        await runGdrive(["mutate", "update", existingReadmeId, readmePath]);
        console.log(`UPDATED:  README.md (${existingReadmeId})`);
        updated++;
      }
    }

    console.log(
      `Drive sync complete: ${uploaded} uploaded, ${updated} updated, ${skipped} already up-to-date.`
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
