# Import and Export Formats - Reference

What every **Export / Download / Print** option in the system produces, and what every **Import / Upload** accepts.
Written from the source code (157 files that read or write Excel, CSV, PDF or Word), not from memory.

- **Export** = the file a button gives you. For each one: where it is, file type, file name, and what is in it.
- **Import** = the file a screen accepts: file types, template columns (`*` = required), and how it is checked.
- Items marked **(summary)** are documented at the level of "what it contains"; their exact cell layout was not
  inspected line by line.

Contents: 1. Shared formats - 2. Exports by module - 3. Imports by module - 4. Observations - 5. Coverage and how this document was made.

---

## 1. Shared formats (used by many exports)

Most exports are built by one of seven shared builders. They look the same wherever they appear.

### A. Table export - "Report" (Excel / PDF)
*Used by:* Detained & Discontinued register, Students overview list, Shortage list (Student Attendance Dashboard),
Day-wise "Attendance Not Marked" and "Subject Attendance Not Marked", Student Attendance history, Topics Covered.
- **Excel:** one sheet called `Report`. Rows from the top: college name (centred, bold, merged across the table),
  title (bold), optional filter line (department, date or range), a blank row, then the header row (bold, light-blue
  fill, thin borders) and the data rows (thin borders). Column widths adjust to the longest value (8 to 40 characters).
  Dates inside cells show as DD/MM/YYYY.
- **PDF:** the same table on A4 with the college letterhead (logo and name) and the title above it.
- **Word (.docx):** only where the screen has a Word option; same content.

### B. Register export - "Attendance Register" (Excel / Word / PDF)
*Used by:* Faculty Attendance Report (My subjects: Day, Month, Period, Semester, Till now, Register).
- Letterhead, title, a block of meta lines (Department, Year / Section, View and range, Generated date and name).
- One table per section or subject: a heading line, a header row, the data rows, optional notes lines.
- A signature row at the foot: **Faculty / HOD / Principal**.
- **Landscape** automatically when a table has 7 or more columns (or when the report asks for it).
- Cells that matter are red (for example "A" for absent, or a percentage below 75).
- Excel sheet name: `Attendance Register`. Files: `.xlsx`, `.docx`.

### C. Student attendance report pack (Excel / print-PDF / CSV)
*Used by:* HOD, College Office, Principal and Vice Principal under Student Attendance reports; class in-charge's "My class".
All are built in the browser from the rows on screen.
| Option | Excel layout | Print / PDF layout |
|---|---|---|
| Detailed Report | One sheet per section (and an "All Sections" sheet). Letterhead and class block on top. Columns: S.No, [Batch], Regd. No, Name, then for every subject three columns **Held, Att, %**, then Total (Held, Att, %), Absent Periods, Days Absent, Classes to Reach 75%. Footer rows: Classes Held, Class Average %, Below 75% per subject. Signature line: Class In-charge / HOD / Principal. | A4 landscape, one page set per section, same columns and footer, red for below 75. |
| Shortage List | Columns: S.No, Section, Regd. No, Name, Held, Attended, Overall %, Classes to Reach 75%, Subjects Below 75%. | Same table, landscape. |
| Subject-wise Sheets | One sheet per subject: S.No, Section, [Batch], Regd. No, Name, Held, Attended, Overall %, Days Absent, Classes to Reach 75%. | - |
| Date-wise Register (up to 62 days) | S.No, Regd. No, Name, one column per date (periods present / held, "A" all-day absent, "OD" on duty), then Held, Present, %, Days Absent. | Same, landscape. |
| CSV | One flat table of the report on screen with every column. | - |


### Pictures of the shared formats

Real files made by the app's own export code, using made-up students (names and Regd. Nos are invented).
Excel pictures show the sheet as Excel would; "Print / PDF" pictures show the page that opens in the print window.
The original sample `.xlsx` / `.html` files are in [export-previews/sample-files/](export-previews/sample-files/).

**A. Table export (Excel, sheet "Report")**
![A table export](export-previews/A-table-report.png)

**B. Register export (Excel, sheet "Attendance Register")** - red "A" marks absence, signature row at the foot.
![B register export](export-previews/B-register.png)

**C1. Student attendance - Detailed Report (Excel)**
![C1 detailed Excel](export-previews/C1-detailed.png)

**C1. Detailed Report (Print / PDF)**
![C1 detailed print](export-previews/C1-detailed-print.png)

**C2. Shortage List (Excel and Print / PDF)**
![C2 shortage Excel](export-previews/C2-shortage.png)
![C2 shortage print](export-previews/C2-shortage-print.png)

**C3. Subject-wise Sheets (Excel, one sheet per subject)**
![C3 subject-wise](export-previews/C3-subjectwise.png)

**C4. Date-wise Register (Excel and Print / PDF)**
![C4 date-wise Excel](export-previews/C4-dateregister.png)
![C4 date-wise print](export-previews/C4-dateregister-print.png)

**C5. Class Day Register (Excel and Print / PDF)**
![C5 day register Excel](export-previews/C5-dayregister.png)
![C5 day register print](export-previews/C5-dayregister-print.png)

### D. CSV files
Plain comma-separated, header row first, UTF-8. Values are quoted when needed. A cell that starts like a formula
(`=`, `@`, `+text`) gets a leading apostrophe so Excel cannot run it. File names carry the date or range.

### E. PDF from the browser
Built in the browser: A4 portrait unless the report is marked landscape, college letterhead, optional "Page x of y",
and (for single-page documents) an option to shrink to one page. No file is stored on the server.

### F. Print window ("Print / PDF")
Opens the printable page in a new window and starts the browser's print dialog; you choose **Save as PDF** or a printer.
If nothing opens, allow pop-ups for the site.

### G. Import pipeline (all imports)
Accepts `.csv` and `.xlsx` (Excel is read on the server). The first row must be the header; headers are matched by
name with spelling variants accepted (for example "Emp ID" for "Employee ID"). A template can be downloaded where marked.
Most imports show a **preview with every bad row listed** and write nothing until the file is clean or you confirm;
many offer a **failed-rows CSV** to fix and upload again.

---

## 2. Exports by module

Menu paths are given by role. "Button" is what you click.

### 2.1 Students
| # | Where | Button | File | Format |
|---|---|---|---|---|
| 1 | Students page (College Office, Principal / VP, HOD) | **Export** | `Students_DD-MM-YYYY.xlsx` | Sheet `Students`, header frozen, filters on. First column S.No, then identity columns (Regd. No, Name, "Course and Year of Study", Department ...), the picked extras (Section, Core Department, Status, Counsellor) and the column groups you tick: **Academic Details, Personal Details, Contact & Address, Family & Guardian, Bank & Documents, Previous Education, Additional Information**. Regd. Nos and phones are text so they keep their leading digits; dates DD/MM/YYYY. Sorted year, department, section, Regd. No. Filters: Course, Department, Year, Status. |
| 2 | Students overview (Principal, HOD, College Office) - focused list | **Excel / PDF** | `Students_<filter>.xlsx / .pdf` | Format A. Title `Students - <filter / section>`, subtitle "n students". Columns: S.No, Regd. No, Name, Section, Today, Attendance, Counsellor, Mobile. Exactly the rows the chosen card or section shows. |
| 3 | Student Strength dashboard | **Excel / CSV / Print** | `.xlsx`, `.csv` | Excel: sheet `Strength` (college name, "<session> - STUDENT STRENGTH", selection and status rule, then matrices: SL NO, BRANCH, one column per year, TOTAL); sheet `Section-wise` (Course, Department, Year, Section, Students + TOTAL). CSV: the same section-wise list. Print: the strength report as a page. |
| 4 | Detained & Discontinued register (HOD, College Office, Principal) | **Excel / PDF** | `<Tab-name>.xlsx / .pdf` | Format A. Columns depend on the tab, after Regd. No, Name, Department, Year: **To Be Placed** - Section, Batch, Detained Date, Detained Semester, Reason. **Repeating** - Section Now, Batch Now, Earlier Section, Earlier Batch, Reason, Placed On. **Discontinued** - Last Section, Reason, Discontinued On, Fee Balance. **Reinstated** - Section Now, Reason (Discontinued), Reinstated On. |
| 5 | Section roster (Academics, section page > Students) | **Export CSV** | `<section>_students.csv` | CSV: Regd Number, Name of the Student, Status, Gender, Email. |
| 6 | Student profile (staff and student) | **Download Profile** | `<RegdNo or Name>_Profile.pdf` | PDF. Header block (Year / Section, Batch, Regulation, Counsellor), then tables: Semester results (Code, Subject, Credits, Grade, Result), Mid Marks (Code, Subject, Mid 1 ...), Internal Marks (Code, Subject, Year, Components, Total), CIE (Code, Subject, Units Submitted, Marks), Detained / Discontinued History (Date, Action, Year / Section, Reason, By), Fees (Academic Year, Fee, [Concession], [Government (FR)], Paid, Balance, FR Status). |
| 7 | Mentoring > a student's mentee record | **Download** | PDF | Mentee record: personal block and the mentoring sections (previous awards, co-curricular, health record, scholarships, internships, placements, competitive exams, higher studies). **(summary)** |
| 8 | Student photo upload | **Download Not-Uploaded List** | `photos-not-uploaded.csv` | CSV: File, Regd. No, Problem. |
| 9 | Certificates > Register | **Export** | `certificate-register.csv` | CSV: Certificate No, Certificate, Student, Regd. No, Branch, Issued on, Issued by, Fee receipt, Status, Revoked reason. |
| 10 | Student fee statement / receipts (Student > Fees, Payments) | **Download / Print** | PDF receipt | Fee receipt page as PDF. **(summary)** |

### 2.2 Student attendance reports (staff)
| # | Where | Button | File | Format |
|---|---|---|---|---|
| 11 | HOD / College Office / Principal / VP > Student Attendance > Reports; class in-charge "My class" | **Export** menu | `Attendance_<course>_<semester>_<section>...` | Format C: Detailed (Excel, Print/PDF), Shortage List (Excel, Print/PDF), Subject-wise Sheets (Excel), Date-wise Register (dialog, Excel or Print), CSV. |
| 12 | Faculty > Attendance Register > Class day register | **Export > Excel / PDF (print)** | `Day_Register_<dept>_Y<year>_<section>_<date>.xlsx` | Letterhead, class block, then one row per student: S.No, Regd. No, Name, then a column per posted period headed `P<n> <subject short code>`; cells **P / A / OD / -**. Red "A". Footer note and signature row (Class In-charge, HOD, Principal). Follows "Show absentees only". |
| 13 | Faculty > Attendance Register > My subjects > Register (period-wise) | **Export** menu | `Attendance_Register_<section>_<subject>_register_<range>.xlsx / .docx` | Format B, landscape. One table per subject you pick: `Sl.No, Roll.No, Student Name, [Section]` then one column per class headed `dd/mm PeriodN (hours)`. Each cell is **A** (absent, red) or the running count of classes attended (1, 2, 3 ...), **OD** on duty, **-** not on that list. |
| 14 | Faculty > Attendance Register > My subjects > Day / Month / Period / Semester / Till now | **Export** menu | `Attendance_Register_<section>_<view>_<label>.xlsx / .docx` | Format B. **Day:** `S.No, Registration Number, Name`, one column per period (P / A / -), and an "Attendance %" column per subject; notes: class-work record and overall %. **Month / Period / Semester / Till now:** per subject `S.No, Registration No., Name, [Section], Held, Attend, %` (red below 75). |
| 15 | Student > Attendance (history) and staff views of one student | **Excel / PDF / Word** | `<fileName>.xlsx / .pdf / .docx` | Format A: `Sl.No., Subject, Held, Attended, %` with a TOTAL row; student identity line (Regd. No, name, course, department, year, section). |
| 16 | Student attendance (single student report) | Download | `<student report>.xlsx` | Sheet `Attendance Report`; title ATTENDANCE REPORT; `Sl.No., Subject, Held, Attend, %` and a TOTAL row. |
| 17 | Student Attendance Dashboard (HOD, Principal) > Shortage list | **Excel** | `attendance-shortage-list.xlsx` | Format A: Regd. No, Name, Section, Department, Classes Held, Attended, Attendance %, Counsellor, Mobile. |
| 18 | Day-wise Not Marked panels (HOD / Principal; Faculty "My Subjects") | **Excel** | `attendance-not-marked-<from>-to-<to>.xlsx`, `subject-attendance-not-marked-<view>-<from>-to-<to>.xlsx` | Format A of the rows on screen. **(summary)** |
| 19 | Attendance reports (Section reports view) | **Export CSV** | `attendance-<kind>-daily|monthly-<timestamp>.csv` | CSV of the report on screen (daily, monthly or period; kinds All, Absent, Shortage). |
| 20 | Exam Cell > Attendance Report | Excel / PDF | `.xlsx`, `.pdf` | Table: Regd. No, Name, Section, Held, Attended, Attendance %. |
| 21 | Faculty > Topics Covered | Excel / PDF | `.xlsx`, `.pdf` | Sheet `Topics Covered`; title TOPICS COVERED; columns S.No, Date, No. of Periods, Topics. |
| 22 | HOD / Principal > Day Report | **Print / PDF**, Excel, Word | `Day_Report_<date>.pdf / .xlsx / .docx` | One table: Section, Period, Subject, Faculty, Status, Present, Absent (Regd. No), Notes, Class Work. PDF has a running header and "Page x of y". |
| 23 | HOD / Principal > Day Report > Period tab | **Excel** | `<name>_<from>_<to>.xlsx` | Three tables, each with its own button: **Day by Day** (Date, Classes Due, Posted, Not Posted, Attendance %, Absent All Day, On Leave, Cover Missing, Adjustments, Permissions, Late, Offline), **By Faculty** (Faculty, Due, Posted, Not Posted, Late, Offline, Leave Days, Permissions, Gave, Took), **By Section** (Section, Department, Students, Classes Held, Attendance %, Below 75%). |

### 2.3 Faculty and staff records
| # | Where | Button | File | Format |
|---|---|---|---|---|
| 24 | Faculty list (Principal, HOD, College Office) | **Export** (pick fields) | `faculty_export_<date>.xlsx` | Sheet `Faculty`: Employee ID, Full Name (as per SSC), S.No, then one column per ticked field (labels exactly as in the picker), a module band row, frozen Employee ID and Name, filters. IDs, phones, Aadhar and account numbers as text; dates DD-MM-YYYY; numbers as numbers. **One extra sheet per ticked repeating field** (qualifications, publications ...): Employee ID, Full Name, S.No, one column per sub-field, one row per entry. |
| 25 | Faculty / staff (older export) | Export CSV | `faculty_export_<date>.csv`, `staff_export_<date>.csv` | CSV; one row per person, one column per field; repeating fields collapsed into one cell. |
| 26 | Supporting staff lists | Export | `<prefix>_export_<date>.csv` | CSV with the supporting-staff columns. |
| 27 | Faculty Profile Completion | **Export** | `faculty_profile_completion_<suffix>.xlsx` | Sheet `Profile Completion`: Employee ID, Name, Department, Designation, Status, Overall Completion, then one column per profile section (percent). |
| 28 | Faculty profile (Resume) | **Download** | `resume-<name>.pdf` | Resume PDF: personal details, qualifications, experience, Current / Past Teaching Assignments (Internal and External: Academic Year, Year / Branch / Semester / Section, Subject, Passing %, Student Feedback %), publications and more. **(summary)** |
| 29 | Hiring: candidate, offer, appointment | **Download** | `candidate-profile-...pdf`, `offer-letter-...pdf`, `appointment-letter-...pdf`, `acknowledgement-...pdf` | One-document PDFs from templates. **(summary)** |
| 30 | Faculty no-dues certificate | Download | `no-dues-certificate-<name>.pdf` | Clearance table: Office, Department, Library, Hostel Accounts, Accounts, Canteen, Bank, TEQIP. |

### 2.4 Faculty attendance and leave
| # | Where | Button | File | Format |
|---|---|---|---|---|
| 31 | Principal / VP / HOD > Faculty Attendance > Export (Month) (department, college, supporting staff) | **Export Department (Month)** etc. | `attendance-<department|college|supporting-staff>-<YYYY-MM>.csv` | CSV: Name, Role, Department, Total Days, Present, Absent, Half Day, On Leave, On Duty, Holiday, Late Arrivals. |
| 32 | Faculty / staff "My Attendance" (HOD page) | Excel | `.xlsx` | Table: S.No, Date, Day, Check In, Check Out, Status, Remarks. |
| 33 | Faculty Attendance > Monthly Report (HOD, Principal / VP) | **PDF / Excel / CSV** | `faculty-monthly-report-<month>.csv` etc. | Exactly the rows on screen plus a totals row. Columns, in groups: Faculty, Department, Role - **Attendance:** Working Days, Present, Absent, Half Day, Late Arrivals, On Duty - **Leave Taken (Days):** CL, SL, SCL, EL, ..., Other, LOP, Total Leave - **Permissions:** Approved, Hours, Standing - **Classes:** Classes Conducted, As Substitute, Adjusted / Swapped, Marked Late, Marked Offline, Posted by Office. PDF is A4 landscape with letterhead and group headings. |
| 34 | Same page, click a person's name | **PDF** | individual month PDF | Summary box (Working Days, Present, Absent, Half Day, Late Arrivals, On Duty, Leave Taken, LOP, Permissions, Permission Hours) and a day table: Date, Day, Attendance, In, Out, Leave / Permission, Classes Posted. |
| 35 | Leave > Leave Register (history) | **Export CSV / PDF** | `leave-history-<year>[-<month>].csv / .pdf` | Columns: Sno, Employee Code, Employee Name, Department, Date of Joining, Payroll Month, Leaves Taken, Days Attended, Weekly Offs, Holidays, LOP, CL OPB, SL OPB, EL OPB, VC OPB, CL, SL, EL, VC, CL CLB, SL CLB, EL CLB, VC CLB, Category, Location. (The same layout the Leave History import uses.) |
| 36 | Leave register > a request | **Download Leave Application** | `leave-application-<name>.pdf` | The leave application form (applicant, dates, type, reason, approvals). **(summary)** |
| 37 | Location staff (location admin) departments > attendance | Export CSV | `<dept>_attendance_<from>_to_<to>.csv` | Attendance rows for the department and range. **(summary)** |

### 2.5 Timetable and teaching
| # | Where | Button | File | Format |
|---|---|---|---|---|
| 38 | Timetable (section, department, college views; HOD, Principal, faculty, student) | **PDF / Excel** | `<fileBase>.pdf / .xlsx`; `All_Departments_Timetables_<date>.pdf` | Timetable grid: days down the side, periods across, with break columns ("LUNCH BREAK", "SHORT BREAK"); a subject table beneath: S.No, Subject Name, Sub Acr, Subject Code, Faculty. Landscape. Principal's "All departments" is one PDF with a section per page. |
| 39 | Individual / faculty timetable | **Download** | `Timetable-<name>.pdf`, `Faculty-Timetables-<scope>-<stamp>.pdf` | One faculty member's weekly timetable per page. |
| 40 | HOD / faculty > My Teaching | **PDF / Excel** | `Weekly-Timetable-<week>.pdf`, `Semester-Timetable.pdf`, `Faculty-Teaching-Load-<week>.pdf` | Weekly or semester timetable; teaching load table. |
| 41 | Teaching Load (faculty / HOD) | **PDF / Excel** | `.pdf / .xlsx` | Current: Academic Year, Year / Branch / Semester / Section, Subject, Hours Per Week. Past: S.No, Internal / External, Academic Year, Course, Year, Semester, Subject, Type, Passing % (and Student Feedback %). |
| 42 | HOD > Teaching Assignments | **PDF / Excel** | `.pdf / .xlsx` | Landscape. Title "DEPARTMENT TEACHING ASSIGNMENTS & WORKLOAD ALLOCATION". Three tables: by section (S.No, Course & Section, Subject Code, Subject Name, Assigned Faculty, Hours/Wk), by faculty (S.No, Faculty Name, Designation, Department, Assigned Subjects & Sections, Total Hours/Wk), unassigned (S.No, Section, Subject Name, Type, Status, Hours/Wk). |
| 43 | Principal > Timetables > Teaching at this time | **PDF / Excel** | `.pdf / .xlsx` | Sheet `Teaching Now`, title TEACHING AT THIS TIME, columns S.No, Room No, Year, Dept - Sec, Subject, Faculty. |
| 44 | Principal > Timetables > Free faculty | **PDF / Excel** | `.pdf / .xlsx` | Sheet `Leisure Faculty`, title LEISURE FACULTY, columns S.No, Employee ID, Name, Free. |
| 45 | Exam Cell > Mid Timetable | **PDF** | `.pdf` | Landscape sheet: branches down, days across, a time per session where it differs. |
| 46 | Past Semesters (HOD / faculty) | Download | `Past-Timetable-<dept>-Sem<n>-<year>.pdf` | Archived timetable of a finished semester. |
| 47 | Academic Calendar (Principal, HOD, Student) | **PDF / Excel** | `<calendar name>.pdf / .xlsx` | Table: Semester, Description, From, To, Duration (Weeks), with a revised-calendar variant. |

### 2.6 Exams and marks
| # | Where | Button | File | Format |
|---|---|---|---|---|
| 48 | Semester results import (Exam Cell) | **Download Template** | `semester_results_template.xlsx` | Header: Regd. No, Subject Code, Grade, University SGPA; one sample row. |
| 49 | Faculty > Internal Marks | **Download sheet** | `<subjectCode>_<section>_internal-marks.xlsx` | Sheet `Marks`: Regd. No, Name, then per component `<Component> - Absent` and one column per question `<Component> - <label> (/max)`. Upload the same file back. |
| 50 | Exam Cell > Mid Marks > Download Sheet | Download | `MID<n>_<code>_<branch>_marks.xlsx` | Regd. No, Name, Section, Absent, one column per question; a "Max Marks" row (and "Paper Max") for the Exam Cell to fill. |
| 51 | Mid Marks report per section (Exam Cell, HOD, Principal) | **Excel / PDF** | `Mid<n>_Marks_<dept>_<year>_<section>.xlsx / .pdf` | Letterhead, report title, class line (course · year · semester · department · section), header `SL NO, REGISTRATION NUMBER, NAME OF THE STUDENT, <one column per subject code>`, then rows; signature row Class In-charge / HOD / Principal. |
| 52 | Faculty > Mid Marks sheet | Download CSV | `Mid-<n>_<subject>_<section>.csv` | Regd. No, Name, one column per question labelled with its maximum. |
| 53 | Exam Cell > Mid Marks overview / progress | Export CSV | `Mid_Marks_Entry_Progress.csv` | Branch, Subject Code, Subject, Section, Faculty, Status, Students Complete, Students, CO Pending. |
| 54 | CIE (faculty) | **Download Template** | `CIE-<code>-<section>.xlsx` | Marks template for one unit of one section. **(summary)** |
| 55 | Results Analysis (Exam Cell, HOD, Principal) | Export CSV | `.csv` | Backlog list: Regd. No, Name, Branch, Backlogs, Subjects. |
| 56 | Exam Seating | **Export CSV / Print** | `<name>-seating.csv`, `<name>-notice-board.pdf` | CSV: Room, Block, Floor, Bench (or Seat), Regd. No, Name, Section. PDF: notice-board charts by room. |
| 57 | Exam Fees | **Export Paid / Export Not Paid** | `exam-fee-paid-<exam>.csv`, `exam-fee-not-paid-<exam>.csv` | Paid: Regd. No, Name, Branch, Subject Codes, Subjects, Late Fee, Amount, Receipt Nos. Not paid: Regd. No, Name, Branch. |
| 58 | Invigilation (Exam Cell) | **Excel / PDF** | `<report name>.xlsx / .pdf` | A table per report (duty lists, summaries) with the schedule name as subtitle. **(summary)** |
| 59 | Mid question bank, paper set, final paper, answer key | Download / Print | `MID<n>_<code>_<branch>_Paper-<n>.pdf` etc. | Question paper PDFs (header with Regd. No boxes, parts, marks). Part-wise or whole-paper layouts. **(summary)** |
| 60 | Subjects Matrix (Academics) | **PDF / DOCX** | `<course>_<view>_<regulation>.pdf / .docx` | Tables per department / year / semester or one consolidated table. Pick columns from: S.No, Subject Code, Subject Name, Short Code, Department, Year / Sem, Category, Type, L, T, P, Hrs/Wk, Credits, Marks (I+E=T). Optional L-T-P and Credits totals. Non-teaching subjects included only when the box is ticked. |
| 61 | Subjects master (Academics) | Export | `subjects_<name>.csv` | Subject list as CSV. **(summary)** |
| 62 | Syllabus | **PDF** | `syllabus.pdf` | The syllabus document for a subject. |

### 2.7 Fees, payroll and finance
| # | Where | Button | File | Format |
|---|---|---|---|---|
| 63 | Fees > Dashboard | **Download Excel** | `Fees_Dashboard_<year>.xlsx` | Four sheets. **Category Summary:** Category, Students, Total Fee, Government (FR), To be Paid by Student, Fee Paid, Balance, Overdue, Collected %, Fully Paid, Partly Paid, Not Paid. **Branch x Category:** Branch, per category Collected / Balance (or Students / Govt Due for A-FR), Total Collected, Total Balance. **FR Reimbursement:** Branch, Not Released (Students, Amount), Partially Released (Students, Released, Pending), Fully Released (Students, Amount), Government Share, Released, Pending. **Outstanding Balances:** Regd. No, Name, Branch, Section, Category, Fee, Student Pays, Paid, Balance, Last Paid. |
| 64 | Fees > Dashboard | **Download CSV** | `fee-balances-<year>.csv`, `fee-<view>-<year>.csv`, `fee-overdue-<year>.csv` | The list on screen as CSV. |
| 65 | Fees > Permissions | **Excel** | `Fee_Permissions.xlsx`, `Fee_Permissions_Students.xlsx` | Permissions: Regd. No, Name, Department, Section, Academic Year, Type, Part 1, Part 1 Date, Part 2, Part 2 Date, Paid Towards, Still Owed, Status, Reason, Given By, Given On. Students: Regd. No, Name, Department, Year, Section, To Pay, Paid, Balance, FR (Government), Overdue, Permission, Pay By. |
| 66 | Fees > Day Book, Dues, Collect | Export | Excel / CSV / PDF receipt | Day book and dues lists as tables; receipt as PDF. **(summary)** |
| 67 | Scholarship | Excel | `.xlsx` | FR / NFR list and receipt sheets. **(summary)** |
| 68 | Payments (Accounts) | **Export** | `payments_<from>_<to>.csv`, `exam_fee_payments_<from>_<to>.csv` | Date, Receipt no., Order no., Student, Regd. No, For, Amount, Status, CCAvenue ref, Bank ref, Mode, Refunded, Note. |
| 69 | Payroll > Salary register | Download | `<run>.xlsx` | One sheet per month. Two sections, **Teaching Staff** and **Non Teaching Staff**. Columns: S.No, Emp Code, EmpName, Pay Days, DEPT, Gross_Actual, one column per earning, [Arrears / Other], deductions, Net; a `REPORT TOTAL` row. |
| 70 | Payroll > Bank file | Download | `Bank_<month>.csv` | S.No, Employee ID, Name, Account No, IFSC, Bank, Amount, then a TOTAL row. |
| 71 | Payroll > Statutory | Download | `Statutory_<month>.xlsx` | Sheets **PF** (S.No, Employee ID, Name, UAN, Gross, EPF wages, EPS wages, EDLI wages, EE share 12%, ER EPS 8.33%, ER EPF diff, NCP days), **ESI** (... IP number, Days paid, ESI wages, Employee 0.75%, Employer 3.25%), **PT** (PT per person, People, Amount), **TDS** (24Q: S.No, Employee ID, Name, PAN, Regime, Gross, TDS), each with a TOTAL row. |
| 72 | Payroll > Annual register | Download | `Annual_Salary_Register_<FY>.xlsx` | Sheet `FY <year>`: Employee ID, Name, Dept, PAN, `Net <Month>` for every month, Gross, PF, PT, TDS, Advance, Other ded., Net. |
| 73 | Payslip (staff, Accounts) | **Download** | `<name>_<month>.pdf` | Payslip PDF. **(summary)** |
| 74 | Finance > Reports | **Excel / PDF** | `financial-report-<period>.xlsx / .pdf` | Excel: sheet `Summary` (Metric, Value) and sheet `By Department` (Department, Allocated, Utilized, Remaining). |

### 2.8 Hostel, library, visitors, events, circulars and others
| # | Where | Button | File | Format |
|---|---|---|---|---|
| 75 | Visitor Passes > Desk | **Export CSV** | `.csv` | Pass No, College, Visitor, People, Mobile, Purpose, Meeting, Kind, Status, Entered, Gate In, Met, Left, Vehicle. |
| 76 | Visitor Passes / Theatre tickets | **Print Pass / Ticket** | PDF / print | A pass card with a QR code. |
| 77 | Hostel > Incident reports | **Download** | `hostel-incidents-<range>.pdf` | Incident report grouped by college with colour bands. |
| 78 | Event Requests | **Export Report** | `.xlsx / .pdf` | Sections you tick: Register, Faculty, Department, Overview. Register columns: S.No, Faculty, Department, Type of Event, Type of Program, Name of Event, National / International, From, To, Place, Resource Persons, Request Status, Event Status. |
| 79 | Circulars | **Print / Download** | PDF | The circular on letterhead. |
| 80 | Library, R&D, Scholarship, Special Faculty | various | `.csv / .xlsx` | Most are the import templates in section 3, plus lists exported as tables. **(summary)** |

---

## 3. Imports by module

All accept `.csv` and `.xlsx` unless noted. Rules shared by all: see section 1G.
`*` = required. Dates are as typed in the template.

### 3.1 Students
| Screen | Template | Columns | Notes |
|---|---|---|---|
| Add Students (College Office > Students > Import) | `student_roster_template.xlsx` | The 83 fields of the roster, in order: Regd. No, Name (as per SSC)*, Student Type, Course*, Department*, Current year of Study*, Admission No, Hall Ticket No, Student Mobile No*, Date of Admission, Date of Joining, Admission Type, Seat Type, Entrance Type, Entrance Rank, JEE Rank, JEE %, Scholarship, Gender, Date of Birth (YYYY-MM-DD), Blood Group, Caste, Sub Caste, Religion, Nationality, Mother Tongue, parents and guardian details, Land Line No, Email, Aadhar, Ration Card, bank details, Last Attended Institution, Distance, Hosteller, Physically Handicapped, addresses, State, District, outside-AP and family-ID answers, SSC / Inter / Diploma / Degree blocks, Remarks. Login Password is also accepted. | Either a Regd. No or a Student Mobile No is enough per row. The college's own admission sheet (Sl.No, Roll.No ...) is read as it is. |
| Update student data | `student_data_update_template.xlsx` | Regd. No plus the fields you pick. | Blank cell = nothing changes. Results and an "Old Values (backup)" CSV can be downloaded. |
| Map Regd. Nos | `.csv` | Student Mobile No, Regd. No. | Result CSV: Row, Student Mobile No, Regd. No, Name, Status, Outcome, Reason, Student. |
| Hosteller List | any file with a Regd. No column | Regd. No | Preview download: Regd. No, Name, Class, Current Hosteller, File Data, Final, Note. |
| Hosteller Check | `hosteller_check_template.csv` | S No, Register Number, Hosteller (Yes/No) | Report: S No, Register Number, Hosteller (File), Student, Class, Hosteller (Record), Result. |
| Final list sync | `.xlsx / .csv` | The college's final list (Regd. No, Name, Hall Ticket ...) | Outputs problems and all changes as CSV. |
| Photos | image files | File name = Regd. No | Batch upload; failures CSV (File, Regd. No, Problem). |
| Promotions (department allotment) | `.csv / .xlsx` | Regd. No*, Department* (aliases: Branch, Allotted Branch ...) | Moves first-year students to their branch. |
| Past student attendance | `past_student_attendance_template.xlsx` | Two layouts: (a) Regd. No, then one column per date; (b) university register: S.No., Regd.No., date columns, CC, AC, % of Attendance. Marks: p / A. | Four steps: Upload, Match sections, Preview, Import. |
| Student attendance import (College Office) | same | same | - |

### 3.2 Faculty, staff and departments
| Screen | Template | Columns | Notes |
|---|---|---|---|
| Faculty import (HOD) | `faculty_import_template.xlsx` | Employee ID*, Honorific, Dept Code*, Full Name (as per SSC)*, Name (as per PAN), College Email*, Login Password (min 8)*, Mobile No*, Designation*, Highest Qualification*, Employee Category*, Date of Joining (DD-MM-YYYY)*, Gender*, Date of Birth (DD-MM-YYYY)*, Name (as per Aadhar), Aadhar No*, PAN No*, Ratification Status*. | Designation and Honorific lists come from the college's own options. |
| Supporting staff (HOD) and Non-Technical staff (College Office) | `supporting_staff_import_template.xlsx`, `non_technical_staff_import_template.xlsx` | Employee ID, Dept Code*, Full Name (as per SSC)*, Name (as per PAN), College Email, Login Password*, Mobile No*, Designation*, Highest Qualification*, Employee Category, Date of Joining Institution (YYYY-MM-DD)*, Gender*, Date of Birth (YYYY-MM-DD)*, Name (as per Aadhar), Aadhar No*, PAN No*. | Mobile No is unique and is the sign-in name. For office staff in an office unit, set Dept Code to the unit's code or leave it blank. |
| College Email bulk update | `faculty_college_email_template.xlsx` | Employee ID, New College Email. | Result CSV: File row, Employee ID, Result, Old college email, New college email, Details. |
| Departments | `departments_import_template.csv` | Department Name*, Short Code*, HOD Email. | - |
| Location staff (location admin) | `location_staff_import_template.csv / .xlsx` | Staff columns plus reference sheet: Available Departments, Department Code, Available Shifts, Shift Timings. | - |
| Special Faculty (Principal) | `special_faculty_template.csv` | Name and details per coach. | **(summary)** |
| Faculty attendance import (Principal / HOD) | `attendance_import_template.csv` | Employee ID*, Date (YYYY-MM-DD)*, Status*, Check In (HH:MM), Check Out (HH:MM), Remarks. | - |
| Candidates (HR / HOD) | `candidate-import-template.xlsx` (`.xlsx .xls .csv`) | Name, Email, Mobile, Source, Referred By, Address. At most 500 rows. | Duplicate mobile or email is reported. |

### 3.3 Leave
| Screen | Template | Columns | Notes |
|---|---|---|---|
| Leave history (monthly) | `leave_history_import_template.csv` | Sno, Employee Code, Employee Name, Department, Payroll Month (YYYY/MM/DD)*, Leaves Taken, Days Attended, Weekly Offs, LOP, CL OPB, SL OPB, EL OPB, VC OPB, CL, SL, EL, VC, CL CLB, SL CLB, EL CLB, VC CLB. | Opening balance (OPB), taken, closing balance (CLB) per leave type. |
| Leave history (yearly) | `leave_history_yearly_import_template.csv` | Employee Code, Employee Name, Year*, CL, SL, EL, VC, Weekly Offs, Holidays. | - |

### 3.4 Academics, exams and calendar
| Screen | Template | Columns | Notes |
|---|---|---|---|
| Master subjects | `subjects-import-template.csv` (`.csv .xlsx .xls`) | Category*, Subject Name*, Subject Code*, L*, T*, P*, Credits*, Short Code, Type, Custom Category, Internal Marks, External Marks, Total Marks. | - |
| Academic calendar | `academic-calendar-<year>-year-template.csv` | Semester, Description, From, To (DD/MM/YYYY; To blank for a single day). | The university's own Excel sheet is also read as it is. |
| Holidays | `holidays_import_template.csv` | S.No, Occasion*, Date (DD/MM/YYYY)*, Type, General / Special, Years, Branches, Hostellers Outing. | - |
| Semester results | `semester_results_template.xlsx` | Regd. No, Subject Code, Grade, University SGPA. | Imported as grades per branch; one draft per branch. |
| Exam rooms | `.xlsx / .csv` | Room, Benches, Students per bench, Columns (aliases accepted). | - |
| Internal marks | the downloaded `..._internal-marks.xlsx` | See export 49. | Must be the `.xlsx` you downloaded, filled in. |
| Mid marks (Exam Cell) | `MID<n>_..._marks.xlsx` | Regd. No, Name, Section, Absent, questions. | See export 50. |
| Mid files (college workbooks) | the college's own marks workbooks | One workbook per subject per section; one sheet per component; Regd. No, Name, Subject Code, Subject Name, Q1 ... Total. | Checked: our total must equal the file's total. |
| CIE marks | `CIE-<code>-<section>.xlsx` | Per unit. | **(summary)** |

### 3.5 Fees, payroll and others
| Screen | Template | Columns | Notes |
|---|---|---|---|
| Fees > Import previous | the college's accounting sheets | **Debit notes:** Regd. No (or Account Code, Roll No, Hall Ticket No), Category, Total Fee (Debit Amount), Admission Type, Payment (FR / NFR), Tuition Fee, Scholarship Fee, Fee Type, Voucher No, Voucher Date. **Receipts:** Regd. No, Amount, Date (Voucher Dt), Voucher No, [Mode, Bank, Reference, Fee Type]. | Preview with row results (New / Updated / Kept / Error) before saving. |
| Payroll > Pay structures | `pay_structures.xlsx` | Salary sheet per employee. | - |
| Payroll > Monthly deductions | `Deductions_<month>.xlsx` | Employee ID and deduction columns. | - |
| Payroll > Salary advances | `salary_advances.xlsx` | Employee ID, Name, Advance amount, Recovered so far, Monthly recovery, Monthly %, First month, Note. | A "what to enter" sheet is included. |
| Payroll > Income tax | `tax_paid_so_far_<FY>.xlsx` | Employee code, Name, Regime, Paid up to, amounts. | - |
| Scholarship | FR / NFR list; receipts | Regd. No, FR / NFR; Regd. No, Amount, Instalment. | - |
| Library books | `book-catalog-template.csv` | Title*, Author*, ISBN*, Total Copies*, Category, Publisher. | - |
| Hostel rooms | `hostel_rooms_template.csv` | Block Code, Floor, Room No, AC (Yes/No), Beds. | |
| Hostel allotment | `.csv` | College, Register Number, Block, Room No, Bed No. | |
| R&D publications | `research_publications_import_template.csv` | Sl. No, Publication Details, Month & Year*, SVECW-First Author*, Dept., Author Position, Indexed (Scopus/WoS), Journal / Conference / Book Chapter, Faculty / Student, Impact Factor, SJR, Quartile, Name of the Journal / Conference*, ISBN / ISSN, Scopus Link, Paper Link. | - |

---

## 4. Observations from the review

These are differences between exports and imports that make the formats harder to learn. Nothing here is broken; each is a
candidate for tidy-up.

1. **The student ID column has seven names:** "Regd. No" (most screens), "Regd Number" (section roster CSV), "Registration No." and
   "Registration Number" (attendance registers), "REGISTRATION NUMBER" (Mid marks report), "Roll.No" (period-wise register),
   "Register Number" (hosteller files, hostel allotment). The staff ID is "Employee ID" in most places, "Employee Code" in leave
   and payroll, "Emp Code" in the salary register.
2. **Dates are written three ways in imports:** DD-MM-YYYY (faculty import), DD/MM/YYYY (holidays, calendar) and YYYY-MM-DD
   (students, staff, attendance, leave payroll month as YYYY/MM/DD). Exports show DD/MM/YYYY.
3. **"Counsellor" and "Mentor"** are both used for the same role; exports consistently say Counsellor.
4. **Letterhead:** table, register, mid-marks and report-pack exports carry the college letterhead; CSV files and the Fee Dashboard
   Excel have none (they are data files).
5. **Signature rows** are "Faculty / HOD / Principal" on faculty registers and "Class In-charge / HOD / Principal" on student attendance
   and Mid marks reports.
6. **Several import pages say "Upload Filled CSV" but also accept .xlsx** - the button text is the only thing that is out of date.
7. **Formats are not visible where you click.** Only a few screens (the student export dialog, the Subjects Matrix dialog) describe their file.
   Everywhere else you learn the layout by downloading it. This document is the first place all of them are described.

---

## 5. Coverage and method

- **Method:** a scan of every source file that creates or reads Excel, CSV, PDF or Word (157 files: 85 touch Excel, 49 CSV, 72 PDF, 12 Word),
  then reading the builder for each export or template and copying its column lists. Column lists above are as they appear in code today.
- **Marked "(summary)":** about 14 items (letters, receipts, resume and profile PDFs, question papers, invigilation reports, event reports, and some small
  CSV lists). Their purpose and file type are right, but the exact cell layout was not read line by line.
- **Not covered:** anything built on the server only and mailed or stored (for example offer and appointment PDFs sent by email), because
  they are not an export option you click.
- **Keeping it current:** the shared builders (section 1) are in `src/lib/attendance/tableExport.ts`, `src/lib/studentAttendance/sectionReportExport.ts`,
  `src/lib/utils/csv.ts` and `src/lib/pdf/htmlToPdf.ts`. A change there changes every export that uses them.
