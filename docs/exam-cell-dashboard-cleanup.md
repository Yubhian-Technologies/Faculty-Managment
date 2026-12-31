# Exam Cell dashboard: what can be removed

Based on the menu and page code, 31/12/2026. Nothing has been removed yet.

## 1. Recommended to remove

Not examination work.

| Menu item | Page | What it does | Note |
| --- | --- | --- | --- |
| Staff Attendance | `/exam-cell/staff-attendance` | Daily attendance of Exam Cell staff | Keep if the Exam Cell head checks their staff's attendance here |
| Import Attendance | `/exam-cell/attendance-import` | Bulk entry of past attendance for Exam Cell staff | A one-time setup task |
| Staff (phone bottom bar) | same as Staff Attendance | | Remove together with Staff Attendance |

## 2. Old pages that are not in the menu

| Page | What it is | Action |
| --- | --- | --- |
| `/exam-cell/circulars` | Old upload-only Circulars page, replaced by `/exam-cell/official-documents` | Delete the page. Check who else reads `api/college/exam-circulars` before touching the API |
| `/exam-cell/configure` | Forwards to Mid Configuration | Delete once old bookmarks no longer matter |
| `/exam-cell/settings` | Forwards to Mid Configuration | Same |

`/exam-cell/certificate-requests` is also not in the menu, but **keep it**: certificate notifications link to it.

## 3. Your decision

| Menu item | Why it could go | Why it could stay |
| --- | --- | --- |
| My Attendance | Not examination work | It is the person's own check-in and monthly record. Removing it takes away the menu route to mark and correct their attendance |
| My Leave, My Payslips | Not examination work | Their own leave and pay |
| Adjustment Requests | Not examination work | Requests to cover a colleague who is on leave |
| Budget | Finance, not examinations | Needed if the Exam Cell raises its own budget requests |
| Timetable View | Read-only class timetables | Useful when planning Mid dates and invigilation |

## 4. Keep

| Group | Items |
| --- | --- |
| Home | Dashboard |
| Mid Exams | Mid Configuration, Mid Timings & Dates, Mid Timetable, Mid Question Bank, Mid Question Paper, Mid Marks, CIE |
| Exam Conduct | Exam Rooms, Exam Seating, Invigilation |
| Results | Semester Results, Result Rules, Results Analysis, Exam Fees |
| Student Services | Certificates |
| Attendance | Attendance Reports (**student** attendance percentages, used to check who is short) |
| Communication | Circulars, Exam Cell Guidelines |
| Personal | My Profile |

There is no faculty (teaching staff) attendance page in the Exam Cell menu. The attendance items are the Exam Cell's own staff, the person's own record, and the student report.

## 5. How to remove

- **Hide only, no code:** Super Admin > Nav Visibility. This can be undone, but a typed link still opens the page.
- **Remove in code:** the menu entries and phone bottom bar in `components/layout/navConfig.ts`, the page folders, and `components/layout/examCellNav.test.ts`. Access to the data is controlled by each API, so removing a menu item does not by itself block it.
