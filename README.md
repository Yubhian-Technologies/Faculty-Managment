# FMS (Vishnu People) — Faculty Management System

Multi-tenant Next.js 16 (App Router) + TypeScript + Firebase (Auth, Firestore, Storage, Cloud Functions v2) platform for college academics, attendance, leave, exams, fees, payroll, hostel, library, HR, and R&D operations.

For architectural rules, commands, and feature invariants, see [CLAUDE.md](./CLAUDE.md).

## Quick Commands

```bash
npm run dev              # Start Next.js dev server (Turbopack)
npm run build            # Production build
npm run lint             # Run ESLint
npx tsc --noEmit         # Strict TypeScript check
npm test                 # Run Vitest unit & route tests (includes import template guard)
npm run templates:check  # Generate & verify all import templates locally (--dry-run)
npm run templates:sync   # Upload missing templates (+ README.md) to Google Drive (pass -- --update to overwrite existing)
npm run test:e2e         # Run Playwright E2E suite
```

---

## Import Templates (Google Drive Sync Rule)

> **Mandatory Rule:** Every downloadable bulk-import template in this codebase is maintained in a structured copy inside the Google Drive **`Import Templates`** folder:  
> **Drive Folder:** https://drive.google.com/drive/folders/1U8S42f4qc_6YFI2OradBZqrECyr87DIK
>
> **Whenever a new import template is added** (or an existing template's columns, sheets, or format change), you **must**:
> 1. Add/update its generator entry in [`scripts/sync-import-templates.mjs`](scripts/sync-import-templates.mjs) (`TEMPLATE_SPECS` + `generateAllTemplates`).
> 2. Update the **Import Templates Catalog** table below in `README.md`.
> 3. Run `npm run templates:check` and `npm test` (enforced by [`src/lib/import/importTemplates.inventory.test.ts`](src/lib/import/importTemplates.inventory.test.ts)).
> 4. Run `npm run templates:sync -- --only=<template-name>` (or `--update` if modifying an existing file) to push the template and `README.md` directly to the Google Drive **`Import Templates`** folder.

### Import Templates Catalog (`35` Templates across `8` Module Folders)

#### `01-Students/`
| Template File | Format | Generator Source |
|---|---|---|
| `student_roster_template.xlsx` | `.xlsx` | [AddStudentsImport.tsx](src/components/students/AddStudentsImport.tsx), [rosterFields.ts](src/lib/students/rosterFields.ts) |
| `import-regd-nos-template.csv` | `.csv` | [RollNumberMappingImport.tsx](src/components/students/RollNumberMappingImport.tsx) |
| `student_data_update_template.xlsx` | `.xlsx` | [StudentDataUpdateImport.tsx](src/components/students/StudentDataUpdateImport.tsx), [bulkUpdate.ts](src/lib/students/bulkUpdate.ts) |
| `hosteller_check_template.csv` | `.csv` | [HostellerCheckImport.tsx](src/components/students/HostellerCheckImport.tsx) |

#### `02-Faculty-and-Staff/`
| Template File | Format | Generator Source |
|---|---|---|
| `faculty_import_template.xlsx` | `.xlsx` | [hod/faculty/import/page.tsx](src/app/(dashboard)/hod/faculty/import/page.tsx), [csvColumns.ts](src/lib/faculty/csvColumns.ts) |
| `faculty_college_email_template.xlsx` | `.xlsx` | [college-email-import/page.tsx](src/app/(dashboard)/college-office/faculty/college-email-import/page.tsx) |
| `supporting_staff_import_template.xlsx` | `.xlsx` | [supporting-staff/import/page.tsx](src/app/(dashboard)/hod/supporting-staff/import/page.tsx), [csvColumns.ts](src/lib/supportingStaff/csvColumns.ts) |
| `non_technical_staff_import_template.xlsx` | `.xlsx` | [non-technical-staff/import/page.tsx](src/app/(dashboard)/college-office/non-technical-staff/import/page.tsx), [csvColumns.ts](src/lib/supportingStaff/csvColumns.ts) |
| `special_faculty_template.csv` | `.csv` | [principal/special-faculty/page.tsx](src/app/(dashboard)/principal/special-faculty/page.tsx) |
| `location_staff_import_template.csv` | `.csv` | [location-staff-admin/staff/import/page.tsx](src/app/(dashboard)/location-staff-admin/staff/import/page.tsx), [staffCsvColumns.ts](src/lib/location/staffCsvColumns.ts) |
| `location_staff_import_template.xlsx` | `.xlsx` | [location-staff-admin/staff/import/page.tsx](src/app/(dashboard)/location-staff-admin/staff/import/page.tsx), [staffCsvColumns.ts](src/lib/location/staffCsvColumns.ts) |

#### `03-Academics-and-Holidays/`
| Template File | Format | Generator Source |
|---|---|---|
| `departments_import_template.csv` | `.csv` | [principal/departments/import/page.tsx](src/app/(dashboard)/principal/departments/import/page.tsx), [departmentsCsvColumns.ts](src/lib/college/departmentsCsvColumns.ts) |
| `subjects-import-template.csv` | `.csv` | [MasterSubjectImportDialog.tsx](src/components/academics/MasterSubjectImportDialog.tsx), [masterImportColumns.ts](src/lib/subjects/masterImportColumns.ts) |
| `academic-calendar-I-year-template.csv` *(Year I–IV)* | `.csv` | [CalendarImport.tsx](src/components/semester/CalendarImport.tsx), [academicCalendar.ts](src/lib/college/academicCalendar.ts) |
| `holidays_import_template.csv` | `.csv` | [academics/holidays/import/page.tsx](src/app/(dashboard)/academics/holidays/import/page.tsx), [holidayImportColumns.ts](src/lib/college/holidayImportColumns.ts) |

#### `04-Attendance-and-Leave/`
| Template File | Format | Generator Source |
|---|---|---|
| `faculty_monthly_attendance_template.xlsx` | `.xlsx` | [faculty-monthly-attendance/MonthImport.tsx](src/app/(dashboard)/college-office/faculty-monthly-attendance/MonthImport.tsx), [monthlyUploadSheet.ts](src/lib/faculty/monthlyUploadSheet.ts) |
| `attendance_import_template.csv` | `.csv` | [AttendanceImportPage.tsx](src/components/attendance/AttendanceImportPage.tsx), [importCsvColumns.ts](src/lib/attendance/importCsvColumns.ts) |
| `past_student_attendance_template.xlsx` | `.xlsx` | [student-attendance-import/page.tsx](src/app/(dashboard)/college-office/student-attendance-import/page.tsx), [StudentAttendanceImport.tsx](src/components/attendance/StudentAttendanceImport.tsx), [pastImportTemplate.ts](src/lib/studentAttendance/pastImportTemplate.ts) |
| `leave_history_import_template.csv` | `.csv` | [leave-history/import/page.tsx](src/app/(dashboard)/college-office/leave-history/import/page.tsx), [importCsvColumns.ts](src/lib/leave/importCsvColumns.ts) |
| `leave_history_yearly_import_template.csv` | `.csv` | [leave-history/import/page.tsx](src/app/(dashboard)/college-office/leave-history/import/page.tsx), [yearlyImport.ts](src/lib/leave/yearlyImport.ts) |

#### `05-Exams-and-Results/`
| Template File | Format | Generator Source |
|---|---|---|
| `semester_results_template.xlsx` | `.xlsx` | [semester-results/import/page.tsx](src/app/(dashboard)/exam-cell/semester-results/import/page.tsx), [template/route.ts](src/app/api/college/exam-results/batches/[id]/template/route.ts) |
| `CIE-SUBJECT-SECTION-template.xlsx` *(dynamic per section)* | `.xlsx` | [CeaUploadPanel.tsx](src/components/cea/CeaUploadPanel.tsx) |
| `MID1_SUBJECT_BRANCH_marks-template.xlsx` *(dynamic per exam)* | `.xlsx` | [MidMarksUploadDialog.tsx](src/components/exams/MidMarksUploadDialog.tsx), [midMarksUploadRows.ts](src/lib/exams/midMarksUploadRows.ts) |
| `internal-marks-template.xlsx` *(dynamic per batch)* | `.xlsx` | [InternalMarksEntry.tsx](src/components/exams/InternalMarksEntry.tsx) |

#### `06-Fees-Scholarship-and-Payroll/`
| Template File | Format | Generator Source |
|---|---|---|
| `FR_NFR_Template.xlsx` | `.xlsx` | [scholarship/page.tsx](src/app/(dashboard)/scholarship/page.tsx), [scholarshipExcel.ts](src/components/fees/scholarshipExcel.ts) |
| `Government_Receipt_Template.xlsx` | `.xlsx` | [scholarship/receipts/page.tsx](src/app/(dashboard)/scholarship/receipts/page.tsx), [scholarshipExcel.ts](src/components/fees/scholarshipExcel.ts) |
| `pay_structures.xlsx` *(dynamic salary heads)* | `.xlsx` | [PayImportDialog.tsx](src/components/payroll/PayImportDialog.tsx) |
| `tax_paid_so_far_template.xlsx` *(dynamic per FY)* | `.xlsx` | [IncomeTax.tsx](src/components/payroll/IncomeTax.tsx), [taxImport.ts](src/lib/payroll/taxImport.ts) |
| `Deductions_Monthly_template.xlsx` *(dynamic per month)* | `.xlsx` | [MonthlyDeductionsDialog.tsx](src/components/payroll/MonthlyDeductionsDialog.tsx) |
| `salary_advances.xlsx` | `.xlsx` | [SalaryAdvances.tsx](src/components/payroll/SalaryAdvances.tsx) |

#### `07-Hostel-and-Library/`
| Template File | Format | Generator Source |
|---|---|---|
| `hostel_rooms_template.csv` | `.csv` | [HostelBulkImport.tsx](src/components/hostel/HostelBulkImport.tsx) |
| `hostel_allotments_template.csv` | `.csv` | [HostelBulkImport.tsx](src/components/hostel/HostelBulkImport.tsx) |
| `book-catalog-template.csv` | `.csv` | [library/books/import/page.tsx](src/app/(dashboard)/library/books/import/page.tsx) |

#### `08-R-and-D-and-Hiring/`
| Template File | Format | Generator Source |
|---|---|---|
| `research_publications_import_template.csv` | `.csv` | [r-and-d/publications/import/page.tsx](src/app/(dashboard)/r-and-d/publications/import/page.tsx), [publicationsCsvColumns.ts](src/lib/research/publicationsCsvColumns.ts) |
| `candidate-import-template.xlsx` | `.xlsx` | [CandidateImportDialog.tsx](src/components/hiring/CandidateImportDialog.tsx), [candidateImport.ts](src/lib/hiring/candidateImport.ts) |
