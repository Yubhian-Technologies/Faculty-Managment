# FMS: Modules, Users and Permissions

Report date: 17/12/2026. Branch: `semester-flow`.

Sources: `src/types/core.ts` (roles, levels, scopes), `src/components/layout/navConfig.ts` (each role's menu), `src/proxy.ts` (page gating) and the feature notes in `CLAUDE.md`.

**How to read the permission column**

| Term | Meaning |
|---|---|
| **Configure** | Sets the rules, templates or settings the module runs on |
| **Create / Edit** | Adds or changes records |
| **Approve** | Decides, approves, returns, rejects, freezes or publishes |
| **View** | Reads only; no edit controls |
| **Own** | Only the person's own records (resolved from their login on the server) |
| **Scope** | Which records: own department (HOD), own college, own location, or all |

Two rules apply to every module:

1. **The API is the real permission.** Every API route checks the role and scope itself (`lib/auth/verifySession.ts`, `lib/departments/scope.ts`). Hiding a menu item is only for convenience.
2. **The menu can be trimmed per college.** The Super Admin's Nav Visibility setting hides modules or single items for each role in each college. A Resigned / Retired faculty login is read-only everywhere.

---

## 1. User Roles

| # | Role (code) | Shown As | Scope | Level | Home Page | Who Holds It |
|---|---|---|---|---|---|---|
| 1 | `SUPER_ADMIN` | Super Admin | Global | L0 | `/super-admin` | System owner; runs every college and location |
| 2 | `MANAGEMENT` | Management | Global | L1 | `/management/dashboard` | Group management / trustees |
| 3 | `FINANCE` | Finance | Global | L1 | `/finance` | Group finance office |
| 4 | `PURCHASE_DEPT` | Purchase Department | Global | L1 | `/purchase` | Group purchase office |
| 5 | `ADMINISTRATION` | Administration | Location | L2 | `/administration` | Campus (location) administrator |
| 6 | `HR_ADMIN` | HR Admin | Location | L2 | `/hr-admin` | Location HR (location hiring) |
| 7 | `ADMIN_OFFICE` | Admin Office | Location | L2 | `/admin-office` | Location admin office |
| 8 | `LOCATION_STAFF_ADMIN` | Location Staff Admin | Location | L2 | `/location-staff-admin` | Manages campus-level staff (gates, shifts) |
| 9 | `LOCATION_DEPT_HEAD` | Department Head | Location | L2 | `/location-dept-head` | Head of a campus-level department |
| 10 | `ACCOUNTS` | Accounts | Location | L2 | `/accounts` | Accounts office for every college of a location |
| 11 | `SCHOLARSHIP_CELL` | Scholarship Cell | Location | L2 | `/scholarship` | FR / NFR and government fee reimbursement |
| 12 | `VISITOR_PASS_ADMIN` | Visitor Pass Admin | Location | L2 | `/visitor-desk` | Gate desk (one per gate) |
| 13 | `DEPUTY_CHIEF_WARDEN` | Deputy Chief Warden | Location | L2 | `/deputy-chief-warden` | Head of campus hostels |
| 14 | `WARDEN` | Warden | Location | L3 | `/warden` | Warden of the hostel blocks given to them |
| 15 | `PRINCIPAL` | Principal | College | L3 | `/principal` | College head |
| 16 | `VICE_PRINCIPAL` | Vice Principal | College | L3 | `/vice-principal` | Same authority as the Principal, plus own pages |
| 17 | `COLLEGE_ADMIN` | College Admin | College | L3 | `/college-admin` | Role login that holds every college role (works as Principal, VP, every HOD, offices) |
| 18 | `DIRECTOR` | Director | College | L3 | `/principal` | Treated as Principal |
| 19 | `HOD` | Head of Department | College | L4 | `/hod` | Department head (a seat; also sub-departments / managed branches) |
| 20 | `DEPARTMENT_OFFICE` | Department Office | College | L4 | `/hod` | Department office; works with the HOD's authority (cannot appoint its own successor) |
| 21 | `COLLEGE_OFFICE` | College Office | College | L4 | `/college-office` | Administrative office of the college; views the whole college |
| 22 | `ACADEMICS` | Academics | College | L4 | `/academics` | Dean Academics: curriculum, syllabus approval |
| 23 | `EXAM_CELL` | Exam Cell | College | L4 | `/exam-cell` | Mid exams, seating, invigilation, results |
| 24 | `HR` | HR | College | L4 | `/hr` | College recruitment desk |
| 25 | `WEBMASTER` | Webmaster | College | L4 | `/webmaster` | Creates logins, resets passwords |
| 26 | `R_AND_D` | R&D | College | L4 | `/r-and-d` | Research office |
| 27 | `RND_COORDINATOR` | R&D Coordinator | College | L4 | `/rnd-coordinator` | One per department; reviews research records |
| 28 | `T_AND_P` | T&P | College | L4 | `/t-and-p` | Training and placement |
| 29 | `PLACEMENT_DEPT` | Placement Department | College | L4 | `/placement-dept` | Placement office |
| 30 | `IQAC_COORDINATOR` | IQAC Coordinator | College | L4 | `/iqac-coordinator` | Quality assurance cell |
| 31 | `LIBRARY` | Library | College | L4 | `/library` | Librarian |
| 32 | `HOSTEL` | Hostel | College | L4 | `/hostel` | College hostel office |
| 33 | `PD` | Physical Education Director | College | L4 | `/pd` | Sports director (certificates, leave, profile) |
| 34 | `THEATRE_ADMIN` | Theatre Admin | College | L4 | `/theatre-admin` | Hostel movie shows, tickets, food |
| 35 | `COLLEGE_ACCOUNTS` | College Accounts | College | L4 | `/college-accounts` | College-level accounts desk |
| 36 | `COLLEGE_STAFF` | College Staff | College | L4 | `/college-staff` | Other staff titles (may be Timetable Incharge, CRT trainer) |
| 37 | `PANEL_MEMBER` | Faculty | College | L5 | `/panel` | Teaching faculty (also interview panel member) |
| 38 | `SPECIAL_FACULTY` | Special Faculty | College | L5 | `/special-faculty` | Coaches, counsellors and similar |
| 39 | `STUDENT` | Student | College | L6 | `/student` | Students |
| 40 | `CLASS_LEADER` | Class Leader | College | L6 | `/class-leader` | Class representative login |

**Notes**

- **Seats.** One login can hold several roles. For example, a faculty member may also hold the HOD seat. The "Working as" switcher shows one role's menu at a time.
- **Duties assigned to faculty.** Timetable Incharge, Class In-charge, Counsellor, Mid paper setter and approver are not roles. They are duties given to a faculty login, and they open extra items in that login's menu.

---

## 2. Index of Modules

| # | Module | Area | Main Users |
|---|---|---|---|
| 1 | [Organization: Locations & Colleges](#1-organization-locations--colleges) | Platform | Super Admin, Management, Administration |
| 2 | [User Accounts & Logins](#2-user-accounts--logins) | Platform | Super Admin, Webmaster, Principal / VP, Administration |
| 3 | [Role Assignments (Seats)](#3-role-assignments-seats) | Platform | Super Admin, Management, Principal / VP, HOD |
| 4 | [Settings & Menu Visibility](#4-settings--menu-visibility) | Platform | Super Admin, Principal / VP, College Admin, Administration |
| 5 | [Audit Logs](#5-audit-logs) | Platform | Super Admin, Principal / VP, College Office |
| 6 | [Dashboards & Day Report](#6-dashboards--day-report) | Platform | Every role |
| 7 | [Courses, Departments & Sections](#7-courses-departments--sections) | Academics | Principal / VP, HOD, Academics, College Office |
| 8 | [Curriculum & Subjects](#8-curriculum--subjects) | Academics | Academics, Principal / VP, HOD |
| 9 | [Subject Syllabus](#9-subject-syllabus) | Academics | HOD, Academics, Faculty |
| 10 | [Academic Calendar & Semester Flow](#10-academic-calendar--semester-flow) | Academics | Principal, College Admin, College Office, everyone (view) |
| 11 | [Subject Allocation (Teaching Assignments)](#11-subject-allocation-teaching-assignments) | Academics | HOD, Timetable Incharge, Faculty |
| 12 | [Timetable](#12-timetable) | Academics | HOD, Timetable Incharge, Principal, Faculty, Students |
| 13 | [Holidays](#13-holidays) | Academics | Principal / VP, College Office, everyone (view) |
| 14 | [Counselling (Mentoring)](#14-counselling-mentoring) | Academics | HOD, Faculty, Principal / VP, Students |
| 15 | [Lab Batches & Class Representatives](#15-lab-batches--class-representatives) | Academics | Faculty (Class In-charge), HOD |
| 16 | [Subject Feedback](#16-subject-feedback) | Academics | HOD, Faculty, Principal / VP, Academics, Students |
| 17 | [Student Records](#17-student-records) | Students | College Office, HOD, Principal / VP, Faculty, Students |
| 18 | [Detained, Discontinued & Promotion](#18-detained-discontinued--promotion) | Students | HOD, College Office, Principal / VP |
| 19 | [Student Attendance](#19-student-attendance) | Students | Faculty, HOD, Principal / VP, College Office, Exam Cell, Students |
| 20 | [Student Permissions (On Duty)](#20-student-permissions-on-duty) | Students | Students, Faculty, HOD, Principal / VP |
| 21 | [Day Scholar Gate Pass](#21-day-scholar-gate-pass) | Students | Students, HOD, Faculty |
| 22 | [Certificates](#22-certificates) | Students | Principal / VP, College Office, approvers, Students |
| 23 | [Student Profile PDF](#23-student-profile-pdf) | Students | HOD, Counsellor, Principal / VP, T&P, Placement |
| 24 | [WhatsApp Messages to Parents](#24-whatsapp-messages-to-parents) | Students | Super Admin, College Admin, HOD, Principal / VP |
| 25 | [Mid Exam Setup](#25-mid-exam-setup) | Exams | Exam Cell |
| 26 | [Mid Question Bank & Question Papers](#26-mid-question-bank--question-papers) | Exams | Faculty, HOD, Exam Cell |
| 27 | [Mid Timetable](#27-mid-timetable) | Exams | Exam Cell, everyone (view) |
| 28 | [Exam Rooms & Seating](#28-exam-rooms--seating) | Exams | Exam Cell |
| 29 | [Invigilation](#29-invigilation) | Exams | Exam Cell, Faculty |
| 30 | [Internal Marks, Mid Marks & CIE](#30-internal-marks-mid-marks--cie) | Exams | Faculty, HOD, Exam Cell, Principal / VP, Students |
| 31 | [Semester Results & Analysis](#31-semester-results--analysis) | Exams | Exam Cell, HOD, Principal / VP, Students |
| 32 | [Faculty Records & Profiles](#32-faculty-records--profiles) | Faculty & HR | Principal / VP, HOD, College Office, Faculty |
| 33 | [Supporting Staff](#33-supporting-staff) | Faculty & HR | College Office, HOD, Library |
| 34 | [Staff Attendance (Self Check-In)](#34-staff-attendance-self-check-in) | Faculty & HR | All staff, HOD, Principal / VP, College Office |
| 35 | [Leave Management](#35-leave-management) | Faculty & HR | All staff, HOD, Principal / VP, Management, College Office |
| 36 | [Work Adjustments & Class Swaps](#36-work-adjustments--class-swaps) | Faculty & HR | Faculty, HOD, College Admin |
| 37 | [Recruitment & Hiring](#37-recruitment--hiring) | Faculty & HR | HOD, Principal / VP, HR, College Office, Accounts, Webmaster |
| 38 | [Payroll & Payslips](#38-payroll--payslips) | Faculty & HR | Accounts, College Office, Principal / VP, all staff |
| 39 | [Monthly Department Report](#39-monthly-department-report) | Faculty & HR | HOD, Principal / VP |
| 40 | [Meetings](#40-meetings) | Faculty & HR | HOD, Principal / VP, Management, Faculty |
| 41 | [Budget, Indents & Purchase](#41-budget-indents--purchase) | Finance | HOD, Principal / VP, Finance, Purchase, Management |
| 42 | [Student Fees](#42-student-fees) | Finance | Accounts, College Office, Scholarship Cell, Management, Students |
| 43 | [Online Payments (CCAvenue)](#43-online-payments-ccavenue) | Finance | Accounts, Students |
| 44 | [Event Requests](#44-event-requests) | Finance | Faculty, HOD, Principal / VP, Accounts |
| 45 | [Research & Development](#45-research--development) | Research | Faculty, R&D Coordinator, R&D, College Admin |
| 46 | [Circulars & Notifications](#46-circulars--notifications) | Campus | Principal / VP, Exam Cell, everyone (view) |
| 47 | [Incident Records](#47-incident-records) | Campus | College Office, Principal / VP, HOD, Academics |
| 48 | [Visitor Passes](#48-visitor-passes) | Campus | Staff, Visitor Pass Admin, College Admin, Administration |
| 49 | [Hostel](#49-hostel) | Campus | Administration, Deputy Chief Warden, Warden, Hostel, Students |
| 50 | [Library](#50-library) | Campus | Library, Students |
| 51 | [Sports](#51-sports) | Campus | Administration, Vice Principal, Special Faculty, Faculty |
| 52 | [Theatre (Movie Shows)](#52-theatre-movie-shows) | Campus | Theatre Admin, Students |
| 53 | [Location Staff (Gates, Shifts)](#53-location-staff-gates-shifts) | Campus | Location Staff Admin, Administration, Location Department Head |
| 54 | [Training & Placement](#54-training--placement) | Campus | T&P, Placement Department |
| 55 | [Personal Workspace](#55-personal-workspace) | Personal | Every staff login, Students |

---

## 3. Modules

### Platform

#### 1. Organization: Locations & Colleges
Sets up the group's structure: locations (campuses) hold colleges. Each college is marked Main or Test.

| User | Usage | Permission |
|---|---|---|
| Super Admin | Adds and edits locations and colleges; sets each college's category (Main / Test) | Configure, Create / Edit (all) |
| Management | Browses locations and their colleges | View (all) |
| Administration | Views its own location's colleges | View (own location) |
| Finance, Purchase Department | Browse by location for their requests | View (all) |

#### 2. User Accounts & Logins
Creates the logins people sign in with, and resets their passwords.

| User | Usage | Permission |
|---|---|---|
| Super Admin | All Users, Add User (any role); makes Super Admins with the bootstrap scripts | Create / Edit (all) |
| Management | Adds Administrators | Create (location administrators) |
| Administration | Staff of its location; location roles (Accounts, Scholarship Cell, Visitor Pass Admin, wardens) | Create / Edit (own location) |
| Webmaster | All Accounts; acts on credential requests for new faculty; the only role that resets member passwords | Create / Edit (own college) |
| Principal / VP | Staff roster; promotes staff between roles (`MANAGEABLE_STAFF_ROLES`) | Edit (own college, below Principal) |
| College Office | Changes a faculty member's college email (the login), one at a time or in bulk; makes Supporting Staff logins | Edit (own college) |

#### 3. Role Assignments (Seats)
Appoints people to positions such as Principal, HOD, Vice Principal, Academics or Exam Cell. A seat adds powers to a person's own login.

| User | Usage | Permission |
|---|---|---|
| Super Admin | Assigns any seat in any college | Create / Edit (all) |
| Management | Assigns leadership seats | Create / Edit (all) |
| Principal / VP | Assigns college seats (HOD, VP, Academics, ...) | Create / Edit (own college) |
| HOD | Appoints the Department Office; sub-HOD | Create / Edit (own department) |
| Rule | An exited (Resigned / Retired) or Office-Only faculty member can't be given an academic seat | Enforced by API |

#### 4. Settings & Menu Visibility
College and system settings, including which menu items each role sees.

| User | Usage | Permission |
|---|---|---|
| Super Admin | Nav Visibility per college and role; group leave policy; WhatsApp templates; feature switches | Configure (all) |
| Principal / VP | College settings: attendance timings, late marking days, check-in for classes, self check-in method | Configure (own college) |
| College Admin | Counselling periods switch; posting time after college hours; visitor pass routing; WhatsApp message schedule | Configure (own college) |
| Administration | Campus settings (visitor pass gates and longest pass) | Configure (own location) |
| HOD | Department settings, sub-departments, designations | Configure (own department) |

#### 5. Audit Logs
A record of who changed what.

| User | Usage | Permission |
|---|---|---|
| Super Admin | Every log | View (all) |
| Principal / VP / College Admin | The college's log | View (own college) |
| College Office | The college's log | View (own college) |

#### 6. Dashboards & Day Report
Each role's home page, plus day-wise reports.

| User | Usage | Permission |
|---|---|---|
| Principal / VP / College Admin | College dashboard (Course / Year / Branch filter), Day Report, whole-college student overview | View (own college) |
| College Office | The same college dashboard and Day Report | View only (own college) |
| HOD | Department dashboard (classes, attendance, waiting approvals) and Day Report | View (own department) |
| Accounts | Accounts dashboard across the colleges of its location | View (own location) |
| Every other role | Own dashboard | View |

### Academics

#### 7. Courses, Departments & Sections
Courses, departments, Years Taught and the sections (classes).

| User | Usage | Permission |
|---|---|---|
| Principal / VP / College Admin | Courses & Departments; Years Taught; course catalog | Create / Edit (own college) |
| Academics | Course catalog and course structure | Create / Edit (own college) |
| HOD | Sections, sub-departments | Create / Edit (own department) |
| College Office | Courses & Departments | View only |
| Rule | Changing Years Taught or shortening a course is refused while data still uses those years | Enforced by API |

#### 8. Curriculum & Subjects
Master subjects (by course + regulation) and assigning them to a department's semester.

| User | Usage | Permission |
|---|---|---|
| Academics | Subjects (import / add / edit / rename), assign by code, Subject Departments, subjects taught in parts | Create / Edit (own college) |
| Principal / VP | The same Curriculum screens; sets Subject Departments | Create / Edit (own college) |
| HOD | Subjects of the department and of branches where its subjects are taught; branches with their own Mid papers | View; Edit (own subjects' settings) |
| Exam Cell, Faculty | Subject lists in their own screens | View |

#### 9. Subject Syllabus
Units, Course Outcomes (COs) and the CO–PO mapping for each subject. The Mid exam work reads them.

| User | Usage | Permission |
|---|---|---|
| HOD (of the Subject Department) | Prepares and submits the syllabus; uploads the syllabus PDF | Create / Edit (own subjects, until frozen) |
| Academics | Freezes or returns it; the only one who edits it once frozen | Approve, Edit (own college) |
| Faculty | Reads it from the Mid prep wizard and `/panel/syllabus` | View |

#### 10. Academic Calendar & Semester Flow
Four dates for each semester (Semester Start, Class-Work Start, Class-Work End, Semester End). They decide the semester's phases, when attendance can be posted, and what is archived.

| User | Usage | Permission |
|---|---|---|
| Principal / College Admin / Super Admin | Sets the semester dates; imports the academic calendar from Excel | Configure (own college) |
| College Office | Semester Timings form | View only (dates) |
| HOD, Faculty, Students | Academic calendar | View |
| System | Daily sweep archives each ended semester into Past Semesters | Automatic |

#### 11. Subject Allocation (Teaching Assignments)
Which faculty member teaches which subject in which section.

| User | Usage | Permission |
|---|---|---|
| HOD | Subject Allocation; replaces a faculty member; handles assignment requests | Create / Edit (own department) |
| Timetable Incharge (Faculty / College Staff) | Subject Allocation Requests | Create (departments given to them) |
| Faculty | My Timetable / Teaching Load; adds their own previous teaching assignments | View; Edit (own previous assignments) |
| Rule | Office-Only faculty can't be assigned; an assignment with attendance or marks can't be removed | Enforced by API |

#### 12. Timetable
Weekly class timetable, published per section.

| User | Usage | Permission |
|---|---|---|
| HOD | Builds, publishes and resets the department's timetables | Create / Edit / Publish (own department) |
| Timetable Incharge | Builds timetables for the departments given to them | Create / Edit (given departments) |
| Principal / College Admin | "Edit Timetable" for any section (marked "Updated by ... (Admin)") | Create / Edit (own college) |
| Academics, Exam Cell, College Office | Timetable view | View |
| Faculty, Students, Class Leader | Own timetable | View (own) |

#### 13. Holidays
College holidays, which can be limited to some years or branches.

| User | Usage | Permission |
|---|---|---|
| Principal / VP | Holiday calendar | Create / Edit (own college) |
| College Office | List of Holidays; staff holidays | Create / Edit (own college) |
| Academics, HOD, Faculty | Holiday list | View |
| Students | Holidays for their own class only | View (own) |

#### 14. Counselling (Mentoring)
Each student has one counsellor. Includes counselling periods in the timetable and the student's counselling record booklet.

| User | Usage | Permission |
|---|---|---|
| HOD | Assigns counsellors; My Counselees | Create / Edit (own department) |
| Faculty (counsellor) | Counselees' progress (attendance, results, marks); counselling record; notes | Create / Edit (own counselees) |
| Principal / VP | Counselling overview | View (own college) |
| College Office | Counselling overview | View only |
| College Admin | Turns counselling periods on | Configure |
| Students | Counselling page; counsellor meeting requests | View / Create (own) |

#### 15. Lab Batches & Class Representatives
Splitting a section into lab batches, choosing which batch takes which lab in shared periods, and naming class representatives.

| User | Usage | Permission |
|---|---|---|
| Faculty (Class In-charge) | Lab Batches; Labs in the Same Period; Class Representatives | Create / Edit (own sections) |
| HOD | The same, from the department's students | Create / Edit (own department) |

#### 16. Subject Feedback
Students rate their faculty subject by subject, either named or anonymous.

| User | Usage | Permission |
|---|---|---|
| Principal / VP | Opens a college round; Questions tab; results for the whole college | Create, Configure, View (own college) |
| Academics | Feedback questions | Configure (own college) |
| HOD | Opens feedback for department sections; results | Create, View (own department) |
| Faculty | Opens feedback for their own subjects; own results | Create, View (own) |
| Students | Submit once per subject | Create (own) |
| Rule | Anonymous results show figures only from 5 answers; nobody can see who wrote what | Enforced by API |

### Students

#### 17. Student Records
The student roster: add, import, bulk update, Regd. No mapping, photos, hosteller list and export.

| User | Usage | Permission |
|---|---|---|
| College Office | Students (add / import / update data / photos / hosteller list / export) | Create / Edit (own college) |
| HOD | Students of the department; export; student quick panel | Edit (own department), View |
| Principal / VP | Students overview for the whole college; export | View (own college) |
| Faculty | My Section; Students | View (own sections) |
| Students | Edit own personal, contact, family and bank details, and photo | Edit (own, allowed fields only) |
| Rule | Student Mobile No is unique across all colleges; Hosteller is set by the Office only | Enforced by API |

#### 18. Detained, Discontinued & Promotion
Student lifecycle: detain, discontinue, place in a junior batch, reinstate, semester and year promotion.

| User | Usage | Permission |
|---|---|---|
| HOD | Detain students; place; take out of a section; semester promotion | Create / Edit (own department) |
| College Office | Register; semester promotion | Create / Edit (own college) |
| Principal / VP | Reinstate; remove a discontinuation | Approve (own college) |
| Detained student | Login becomes read-only (fee payment and password still allowed) | View (own) |

#### 19. Student Attendance
Marking periods (live, offline or late), corrections, reports, imports, and the student attendance dashboard.

| User | Usage | Permission |
|---|---|---|
| Faculty | Mark Attendance (also offline), Missed Classes (late marking), Attendance Register, Topics Covered | Create / Edit (own periods) |
| HOD | Student Attendance dashboard and reports; Edit Attendance for any class of the department; import | Edit, View (own department) |
| Principal / VP / College Admin | Reports; edit attendance for any department ("Updated by ... (Admin)") | Edit, View (own college) |
| College Office | Attendance reports (whole college); import student attendance | View, Import |
| Exam Cell | Attendance reports; import | View, Import |
| College Staff (CRT trainer) | CRT Attendance | Create (own CRT periods) |
| Students | Own attendance | View (own) |
| Rule | Counted from the Date of Joining; check-in can be required before marking; edits allowed only inside the edit window | Enforced by API |

#### 20. Student Permissions (On Duty)
Students ask for on-duty / permission days. Approved days are marked On Duty in attendance.

| User | Usage | Permission |
|---|---|---|
| Students | Permissions: apply and track | Create (own) |
| Faculty | Student Permissions (as class in-charge / counsellor) | Approve (own students) |
| HOD | Student Permissions | Approve (own department) |
| Principal / VP | Student Permissions; VP inbox | Approve (own college) |
| College Office | All Requests tab | View only |

#### 21. Day Scholar Gate Pass
A day scholar asks to leave for a run of today's periods. Those periods are locked Absent.

| User | Usage | Permission |
|---|---|---|
| Students (day scholars) | Gate Pass: apply, show the pass, withdraw | Create (own) |
| HOD | Student Gate Passes | Approve / Revoke (own department) |
| Faculty (class in-charge / counsellor) | Student Gate Passes | Approve / Revoke (own students) |

#### 22. Certificates
Certificate types that can be configured, approval steps, issue with a number and QR code, register, No Dues, and public verification.

| User | Usage | Permission |
|---|---|---|
| Principal / VP / College Admin | Setup (types, templates, signatures); approvals; register; revoke | Configure, Approve (own college) |
| College Office | Certificates; starts No Dues for whole classes; issues | Create, Approve (own college); View setup |
| Approvers: HOD, counsellor, class in-charge, Exam Cell, Library, Hostel, Placement, PD, College Accounts, a named login | Certificate requests inbox; clear dues lines | Approve (their own steps) |
| Students | Apply; pay the fee; download | Create (own) |
| Public | `/verify-certificate/[code]` | View (that certificate) |

#### 23. Student Profile PDF
A student's full record as a PDF with a QR verification code.

| User | Usage | Permission |
|---|---|---|
| HOD / Department Office | Download for students of the department | View (own department) |
| Counsellor | Download for own counselees | View (own counselees) |
| Principal / VP / College Admin | Download for any student | View (own college) |
| T&P, Placement Department | Student Profiles search + download | View (own college) |
| Public | `/verify-profile/[code]` | View (that profile) |

#### 24. WhatsApp Messages to Parents
Automatic attendance messages, and HOD reports of attendance + Mid marks sent on demand.

| User | Usage | Permission |
|---|---|---|
| Super Admin | Approved templates per college (Template ID, Channel ID); switches on HOD WhatsApp | Configure (all) |
| College Admin | Turns each automatic message on and sets its time and audience | Configure (own college) |
| HOD | WhatsApp Notifications: send Mid reports; delivery status of own students | Create, View (own department) |
| Principal / VP / College Admin | College WhatsApp dashboard | View (own college) |

### Examinations

#### 25. Mid Exam Setup
Mid Configuration (bank or papers, units, Bloom's levels, outcomes, marks entry, exam format), timings and dates, and question bank deadlines.

| User | Usage | Permission |
|---|---|---|
| Exam Cell | Mid Configuration, Mid Timings & Dates, deadlines, marks categories, Exam Cell Guidelines | Configure (own college) |
| Super Admin | May act for the Exam Cell | Configure |

#### 26. Mid Question Bank & Question Papers
Faculty prepare a question bank or question papers for each branch and subject. The HOD approves them, and the Exam Cell chooses and prints the papers.

| User | Usage | Permission |
|---|---|---|
| Faculty (setter) | Mid Question Bank: prepare, submit, withdraw; preview paper | Create / Edit (own banks, before the deadline) |
| Faculty (others teaching the subject) | Read and leave suggestions | View, Comment |
| HOD | Assigns setters (where "The HOD assigns"); approves / returns; progress | Approve (own / Subject Department) |
| Exam Cell | Progress; chooses papers; prints / finalizes; reopens an approved bank; downloads the PDF | Approve, View (own college) |

#### 27. Mid Timetable
One Mid exam timetable for each branch, with postpone and prepone.

| User | Usage | Permission |
|---|---|---|
| Exam Cell | Builds, publishes, reschedules | Create / Edit / Publish (own college) |
| Principal / VP, College Office | View every branch | View |
| HOD, Faculty | Branches they teach / head | View |
| Students | Own branch | View (own) |

#### 28. Exam Rooms & Seating
Exam rooms and seating plans, built in pairs from the Mid timetable, with door sheets and signature sheets.

| User | Usage | Permission |
|---|---|---|
| Exam Cell | Exam Rooms, Exam Seating: build, check timing, publish, PDFs | Create / Edit / Publish (own college) |
| Principal / VP | Through the API | View |

#### 29. Invigilation
Invigilation duties assigned under rules, published one exam at a time.

| User | Usage | Permission |
|---|---|---|
| Exam Cell | Schedule, rules, assign, auto-fill, override (with reason), publish, reports | Configure, Create / Edit (own college) |
| Faculty | Invigilation Duties: see published duties, acknowledge | View, Acknowledge (own) |

#### 30. Internal Marks, Mid Marks & CIE
Internal exam marks, Mid marks entered question by question or uploaded, and Continuous Internal Evaluation.

| User | Usage | Permission |
|---|---|---|
| Faculty | Internal Marks, Mid Marks, CIE Marks: save / submit; request a change | Create / Edit (own classes, while open) |
| HOD | Internal Marks; CIE plans; view sheets | Configure (CIE plan), View (own department) |
| Exam Cell | Marks entry mode, layouts, opening entry, upload, freeze, reopen, reminders | Configure, Approve (own college) |
| College Admin | Enter on Behalf (internal marks) | Create / Edit (own college) |
| Principal / VP, College Office | Internal Marks | View |
| Students | CIE Marks, Mid Marks (frozen only) | View (own) |

#### 31. Semester Results & Analysis
Grade-based results imported by the Exam Cell, SGPA / CGPA, revaluation, and analysis.

| User | Usage | Permission |
|---|---|---|
| Exam Cell | Result Rules; import; publish / delete drafts; Results Analysis | Configure, Approve (own college) |
| Principal / VP | Results Analysis | View (own college) |
| HOD | Result Analysis | View (own department) |
| College Office | Results Analysis | View only |
| Students | Results (published only) | View (own) |

### Faculty & HR

#### 32. Faculty Records & Profiles
Faculty register, profile modules, profile completion, Office-Only faculty and export.

| User | Usage | Permission |
|---|---|---|
| Principal / VP / College Admin | Faculty; add / import / edit; profile completion; export | Create / Edit (own college) |
| HOD | Faculty of the department; profile completion | Create / Edit (own department) |
| College Office | Faculty pages; changes college email; marks Office-Only faculty | View, Edit (those two actions) |
| Faculty | My Profile; edit own sections | Edit (own) |
| Management | Faculty Details | View (all) |
| Super Admin | Staff Profile Completion Statistics | View (all) |

#### 33. Supporting Staff
Non-teaching staff records. Staff sign in with their Mobile No.

| User | Usage | Permission |
|---|---|---|
| College Office | Supporting Staff; Pay & Promotions; logins | Create / Edit (own college) |
| HOD | Supporting Staff tab of the Faculty page | Create / Edit (own department) |
| Library | Library Staff | Create / Edit (library) |
| Staff member | Own profile (not the Mobile No) | Edit (own) |

#### 34. Staff Attendance (Self Check-In)
Check-in by face scan or phone unlock, late cut-off, standing attendance permissions, early check-out and the monthly report.

| User | Usage | Permission |
|---|---|---|
| Every staff login | My Attendance: check in / out; register face or phone | Create (own) |
| HOD | Faculty Attendance; Permissions; Monthly Report; reset face / phone | Edit, Approve, View (own department) |
| Principal / VP | Faculty Attendance; Permissions; Monthly Report; attendance timings | Configure, Edit, View (own college) |
| College Office | Staff Attendance; Staff Timings; Import; Correct Attendance (incl. Office-Only faculty) | Edit, Import (own college) |
| Library, T&P, Exam Cell | Staff Attendance + Import for their own staff | Edit, Import (own unit) |
| Management | Attendance | View (all) |
| Location Department Head | Daily Attendance; reports | Edit, View (own location department) |

#### 35. Leave Management
Apply for leave (full or half day), cover by substitutes, approvals, balances, register and leave policy.

| User | Usage | Permission |
|---|---|---|
| Every staff login | My Leave: apply, edit, cancel; upload proof | Create (own) |
| Substitute / handover colleague | Work Adjustments: accept / decline cover | Approve (own cover) |
| HOD | Leave Approvals; Leave Register; Manage Leave Balances | Approve, View (own department) |
| Principal / VP (and College Admin acting for them) | Leave Approvals; Leave Register | Approve (own college) |
| Management | Leave Approvals (Principal-level leave) | Approve |
| College Office | Leave History; Manage Leave Balances | View, Edit balances (own college) |
| Super Admin | Leave Policy for all colleges (lock fields) | Configure (all) |
| Location Staff Admin / Department Head | Leave Requests of location staff | Approve (own location) |

#### 36. Work Adjustments & Class Swaps
Hand over or swap a period with a colleague who teaches the same section.

| User | Usage | Permission |
|---|---|---|
| Faculty | Asks; accepts / declines; cancels | Create, Approve (own) |
| HOD | Arranges for department faculty (in force at once); cancels | Create / Edit (own department) |
| College Admin | Leave Cover Requests: answers on behalf of the person | Approve (own college) |

#### 37. Recruitment & Hiring
Hiring requests, candidates, interviews with panel scoring, offers, appointment letters and new faculty logins.

| User | Usage | Permission |
|---|---|---|
| HOD | Raises hiring requests; Hiring Pipeline; candidates; panel scoring | Create, View (own department) |
| Principal / VP | Approves requests, interview plans and final selection; appointment letters | Approve (own college) |
| College Admin | The same decisions, recorded as "<name> (College Admin)" | Approve (own college) |
| HR | Candidates, applications (screening), import, interviews, invitations, offer letters, account requests | Create / Edit (own college) |
| College Office | Hiring Pipeline; candidates; offer letters; documents and joining letter | Create / Edit (own college) |
| Faculty (panel member) | My Interviews: scoring and feedback | Create (assigned batches) |
| Webmaster | Credential Requests: creates the new faculty login | Create (own college) |
| Accounts, College Accounts | Offer letters / hiring journey; pipeline | View, Edit (pay terms) |
| Administration, HR Admin, Admin Office, Location Department Head | Location hiring requests, interviews, offers | Create / Approve (own location) |

#### 38. Payroll & Payslips
Pay parts and rules, pay structures, monthly runs, salary advances, income tax (TDS), payslips and statutory files.

| User | Usage | Permission |
|---|---|---|
| Accounts | Payroll setup, pay import, advances, tax rules / profiles, approve / release runs | Configure, Approve (own location's colleges) |
| College Office | Prepares a run; adjusts lines; monthly deductions file; submits | Create / Edit (own college) |
| Principal / VP | Payroll runs | View (own college) |
| Every staff login | My Payslips (released months); tax statement | View (own) |

#### 39. Monthly Department Report
A monthly report per department, with points filled in from other modules automatically.

| User | Usage | Permission |
|---|---|---|
| HOD | Writes and submits the department's report | Create / Edit (own department) |
| Principal / VP | Department-wise / consolidated reports | View, Approve (own college) |
| College Office | Monthly Report | View only |

#### 40. Meetings
HOD meeting requests to the Principal / VP, with minutes and follow-up of actions.

| User | Usage | Permission |
|---|---|---|
| HOD | Requests meetings; records minutes | Create (own) |
| Principal / VP | Accepts / declines / proposes a time; history | Approve (own college) |
| Management | Meetings | View / Create |
| Faculty | Meetings they are part of | View (own) |

### Finance

#### 41. Budget, Indents & Purchase
Department budgets, budget cycles, indents (purchase requests) and finance / purchase clearance.

| User | Usage | Permission |
|---|---|---|
| HOD | Budget; Indents; Purchase Clearance | Create (own department) |
| Principal / VP / College Admin | Budget; Budget Report; Indents; Purchase Clearance | Approve (own college) |
| Finance | Budget management, cycles, approvals, fund allocation, expense requests, indent approvals, payments, receipts, reports, audit | Configure, Approve (all) |
| Purchase Department | Pending / latest / all requests; by category / type | Approve, View (all) |
| Management | Budget; Budget History | View / Approve emergencies (all) |

#### 42. Student Fees
Fee structures (categories A / Spot / B), raising fees, counter and online collection, dues, concessions, FR / NFR and fee permissions.

| User | Usage | Permission |
|---|---|---|
| Accounts | Fees: setup, structures, raise fees, collect, dues, Day Book, cancel receipts | Configure, Create / Edit (own location's colleges) |
| College Office | Fees Dashboard; Collect Fees; Fee Concession Requests; Fee Permissions | Create, View (own college) |
| Management | Fee Concessions: approve the amount or less, or reject | Approve (all) |
| Scholarship Cell | FR / NFR students; Government Receipts; record / reverse releases | Create / Edit (own location) |
| Principal / VP | Fee Dashboard; Fee Permissions | View, Create permissions (own college) |
| HOD | Fee Dashboard; Fee Permissions | View, Create permissions (own department) |
| Faculty (class in-charge) | Class Fees | View (own sections) |
| Students | Fee Details; Payment History; pay online | View, Pay (own) |

#### 43. Online Payments (CCAvenue)
Each college has its own merchant account for certificate and fee payments, with status checks and refunds.

| User | Usage | Permission |
|---|---|---|
| Accounts | Payments: CCAvenue account and keys; list / export; check status; record / send refunds | Configure, Approve (own location's colleges) |
| Super Admin | Same as Accounts | Configure (all) |
| Students | Pay online; payment status; receipts | Create (own) |

#### 44. Event Requests
Requests to hold an event, with budget, going through department, college and accounts approval.

| User | Usage | Permission |
|---|---|---|
| Faculty | Event Requests: raise and track | Create (own) |
| HOD | Event Requests | Approve (own department) |
| Principal / VP | Event Requests | Approve (own college) |
| Accounts | Event Requests | Approve (own location's colleges) |

### Research

#### 45. Research & Development
Eleven kinds of record: publications, research profiles, citation metrics, consultancy, seed funding, sponsored projects, discovery & innovation, Ph.D. supervision, research services, hackathons and innovations.

| User | Usage | Permission |
|---|---|---|
| Faculty | Adds and edits own records from their profile (editing an approved record reopens it and shows the changes) | Create / Edit (own) |
| R&D Coordinator | Reviews records of their department(s) | Approve (own departments) |
| R&D | All modules; R&D Coordinators | Approve, View, Configure coordinators (own college) |
| College Admin | R&D Overview and modules | Approve, View (own college) |

### Campus Services

#### 46. Circulars & Notifications
Circulars published to staff and students, plus in-app notifications.

| User | Usage | Permission |
|---|---|---|
| Principal / VP | Circulars: write, publish, settings | Create / Publish (own college) |
| Exam Cell | Exam circulars | Create / Publish (own college) |
| College Office | Circulars | View only |
| Every login | Notifications; circulars addressed to them | View (own) |

#### 47. Incident Records
Incidents recorded by the office and read by college leadership.

| User | Usage | Permission |
|---|---|---|
| College Office / College Admin | Incident Report: record | Create (own college) |
| Principal / VP | Incident Record | View (own college) |
| HOD | Incident Record | View (own department) |
| Academics | Incident Record | View |

#### 48. Visitor Passes
Passes for outside visitors, walk-ins, and three scans (in, met, out) with a QR code.

| User | Usage | Permission |
|---|---|---|
| Faculty, HOD, VP, Principal, College Office, Special Faculty | Visitor Passes: apply; approvals; visitors to meet; mark met | Create, Approve (by routing) |
| Visitor Pass Admin | Scan Pass, New Walk-in, Inside Now, Today's Register (every college of the location) | Create, Scan (own location) |
| College Admin | Routing per applicant role; WhatsApp on / off | Configure (own college) |
| Administration | Gates; longest pass | Configure (own location) |
| Super Admin | Visitor Pass WhatsApp template | Configure (all) |
| Visitor (public) | `/visitor-pass/[code]` | View (own pass) |

#### 49. Hostel
Hostel blocks, rooms, allotments, wardens, representatives, caretakers, assets and incidents.

| User | Usage | Permission |
|---|---|---|
| Administration | Hostel Overview; Wardens & Reps; Asset Management; Incident Reports | Configure, Create / Edit (own location) |
| Deputy Chief Warden | Appoints wardens; rooms, allotments, students, assets, incidents | Create / Edit (own location) |
| Warden | Own blocks: reps & caretakers, assets, incidents | Create / Edit (own blocks) |
| Hostel (college) | Hostel Students; Incident Reports | Create / Edit (own college) |
| Principal / VP | Hostel Students | View (own college) |
| Students | Hostel Representative | Create / Edit (own duty) |

#### 50. Library
Book catalog, loans and reservations.

| User | Usage | Permission |
|---|---|---|
| Library | Book Catalog, Loans, Reservations, Staff | Create / Edit (own college) |
| Students | Library | View, Reserve (own) |

#### 51. Sports
Sports activities and approvals.

| User | Usage | Permission |
|---|---|---|
| Administration | Sports | Configure (own location) |
| Vice Principal | Sports Approvals | Approve (own college) |
| Special Faculty | Sports & Coaching | Create / Edit (own) |
| Faculty | Sports Requests | Create (own) |

#### 52. Theatre (Movie Shows)
Hostel movie shows, seat booking, QR tickets and food orders.

| User | Usage | Permission |
|---|---|---|
| Theatre Admin | Shows, Scan Tickets, Food Menu, Food Orders | Create / Edit (own college) |
| Students | Movie Shows: book, ticket | Create (own) |

#### 53. Location Staff (Gates, Shifts)
Staff employed at campus level (not in a college).

| User | Usage | Permission |
|---|---|---|
| Location Staff Admin | Gates, Departments, Shifts, Attendance, Reports, Leave Requests | Configure, Create / Edit (own location) |
| Administration | The same screens | Configure, Create / Edit (own location) |
| Location Department Head | Staff Roster, Daily Attendance, Reports, Leave Requests, Shift Schedule | Edit, Approve (own location department) |

#### 54. Training & Placement
Student profiles for placement, and the staff of these offices.

| User | Usage | Permission |
|---|---|---|
| T&P | Student Profiles; Staff Attendance; Import Attendance | View, Edit (own unit) |
| Placement Department | Student Profiles; Certificate Requests | View, Approve (own steps) |
| IQAC Coordinator | Dashboard only (no IQAC screens yet) | View |

### Personal

#### 55. Personal Workspace
Items every person has from their own login, whatever role or seat they hold.

| User | Usage | Permission |
|---|---|---|
| Every staff login | My Profile, My Leave, My Attendance, My Payslips, Work Adjustments, Holidays, Notifications | Own |
| Faculty / HOD | My Timetable (teaching load), Academic Calendar | Own |
| Students | Dashboard, Timetable, Attendance, Assignments, Learning Resources, Documents, Peer Learning, Profile | Own |
| Class Leader | Dashboard, Timetable, Profile | Own |
| Resigned / Retired faculty | Read-only: own profile and history only | View (own) |
| College Admin | No personal items (it is a role login, not a person) | — |
