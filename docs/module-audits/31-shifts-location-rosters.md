# Module 31: Shifts & Location Rosters - Audit Report

**Owner:** GurunadaRao (`GurunadaRao`)  
**Backup:** Rishi (`rishikakarla`)  
**Includes:** Shift creation, shift schedule, location staff rosters and attendance

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 29 |
| API routes | 8 |
| Firestore collections used | 7 |
| Test files | 0 |
| Tests passed / failed / skipped | 0 / 0 / 0 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `GurunadaRao` | 63% | 13 |
| `rishikakarla` | 21% | 12 |
| `PujyaNigama26` | 5% | 3 |
| `sreenithyareddi` | 3% | 2 |
| `msivaathmika-netizen` | 3% | 2 |
| `lakshmi-prasad-1` | 3% | 2 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/location-dept-head/attendance`](../../src/app/%28dashboard%29/location-dept-head/attendance/page.tsx) |  |  |  |  |
| [`/location-dept-head/attendance/reports`](../../src/app/%28dashboard%29/location-dept-head/attendance/reports/page.tsx) |  |  |  |  |
| [`/location-dept-head/attendance/shift`](../../src/app/%28dashboard%29/location-dept-head/attendance/shift/page.tsx) |  |  |  |  |
| [`/location-dept-head/shifts/[id]/assign`](../../src/app/%28dashboard%29/location-dept-head/shifts/%5Bid%5D/assign/page.tsx) |  |  |  |  |
| [`/location-dept-head/shifts/[id]/staff`](../../src/app/%28dashboard%29/location-dept-head/shifts/%5Bid%5D/staff/page.tsx) |  |  |  |  |
| [`/location-dept-head/shifts/new`](../../src/app/%28dashboard%29/location-dept-head/shifts/new/page.tsx) |  |  |  |  |
| [`/location-dept-head/shifts`](../../src/app/%28dashboard%29/location-dept-head/shifts/page.tsx) |  |  |  |  |
| [`/location-dept-head/shifts/roster`](../../src/app/%28dashboard%29/location-dept-head/shifts/roster/page.tsx) |  |  |  |  |
| [`/location-dept-head/staff/[id]`](../../src/app/%28dashboard%29/location-dept-head/staff/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/location-dept-head/staff/new`](../../src/app/%28dashboard%29/location-dept-head/staff/new/page.tsx) |  |  |  |  |
| [`/location-dept-head/staff`](../../src/app/%28dashboard%29/location-dept-head/staff/page.tsx) |  |  |  |  |
| [`/location-staff-admin/attendance`](../../src/app/%28dashboard%29/location-staff-admin/attendance/page.tsx) |  |  |  |  |
| [`/location-staff-admin/attendance/shift`](../../src/app/%28dashboard%29/location-staff-admin/attendance/shift/page.tsx) |  |  |  |  |
| [`/location-staff-admin/departments/[id]/edit`](../../src/app/%28dashboard%29/location-staff-admin/departments/%5Bid%5D/edit/page.tsx) |  |  |  |  |
| [`/location-staff-admin/departments/[id]`](../../src/app/%28dashboard%29/location-staff-admin/departments/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/location-staff-admin/departments/new`](../../src/app/%28dashboard%29/location-staff-admin/departments/new/page.tsx) |  |  |  |  |
| [`/location-staff-admin/departments`](../../src/app/%28dashboard%29/location-staff-admin/departments/page.tsx) |  |  |  |  |
| [`/location-staff-admin/locations`](../../src/app/%28dashboard%29/location-staff-admin/locations/page.tsx) |  |  |  |  |
| [`/location-staff-admin/reports`](../../src/app/%28dashboard%29/location-staff-admin/reports/page.tsx) |  |  |  |  |
| [`/location-staff-admin/shifts/[id]/assign`](../../src/app/%28dashboard%29/location-staff-admin/shifts/%5Bid%5D/assign/page.tsx) |  |  |  |  |
| [`/location-staff-admin/shifts/[id]/edit`](../../src/app/%28dashboard%29/location-staff-admin/shifts/%5Bid%5D/edit/page.tsx) |  |  |  |  |
| [`/location-staff-admin/shifts/[id]/staff`](../../src/app/%28dashboard%29/location-staff-admin/shifts/%5Bid%5D/staff/page.tsx) |  |  |  |  |
| [`/location-staff-admin/shifts/new`](../../src/app/%28dashboard%29/location-staff-admin/shifts/new/page.tsx) |  |  |  |  |
| [`/location-staff-admin/shifts`](../../src/app/%28dashboard%29/location-staff-admin/shifts/page.tsx) |  |  |  |  |
| [`/location-staff-admin/shifts/roster`](../../src/app/%28dashboard%29/location-staff-admin/shifts/roster/page.tsx) |  |  |  |  |
| [`/location-staff-admin/staff/[id]`](../../src/app/%28dashboard%29/location-staff-admin/staff/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/location-staff-admin/staff/import`](../../src/app/%28dashboard%29/location-staff-admin/staff/import/page.tsx) |  |  |  |  |
| [`/location-staff-admin/staff/new`](../../src/app/%28dashboard%29/location-staff-admin/staff/new/page.tsx) |  |  |  |  |
| [`/location-staff-admin/staff`](../../src/app/%28dashboard%29/location-staff-admin/staff/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/location/shifts/[id]` | PATCH DELETE |  |  |  |  |
| `/api/location/shifts/rotate` | POST |  |  |  |  |
| `/api/location/shifts` | GET POST |  |  |  |  |
| `/api/location/staff-attendance/report` | GET |  |  |  |  |
| `/api/location/staff-attendance` | GET POST |  |  |  |  |
| `/api/location/staff/[id]` | GET PATCH DELETE |  |  |  |  |
| `/api/location/staff/bulk-import` | POST |  |  |  |  |
| `/api/location/staff` | GET POST |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `locationDepts` |  |  |  |
| `locationUsers` |  |  |  |
| `locations` |  |  |  |
| `reportLocations` |  |  |  |
| `shifts` |  |  |  |
| `staff` |  |  |  |
| `staffAttendance` |  |  |  |

## 6. Automated Tests

No test files matched this module.

## 7. Checks

- [ ] Every menu page opens, on desktop and phone.
- [ ] Add, edit, delete and approve work.
- [ ] Each role sees only what it should; another college's and another department's data is refused.
- [ ] Resigned or retired faculty cannot change anything.
- [ ] Two people acting on the same record at once does not lose a change.
- [ ] Pressing Submit twice does not create two records.
- [ ] Dates are DD/MM/YYYY and use IST.
- [ ] Exports, imports and PDFs match the screen.
- [ ] Notifications reach the right people.
- [ ] Lists load without reading a whole collection when a filtered query would do.

## 8. Findings

Severity: **High** = wrong data, lost data, or access that should be refused. **Medium** = a task cannot be completed. **Low** = wording or layout.

| # | Severity | Screen / route | What happens | Steps to repeat | Fix / PR | Status |
|---|---|---|---|---|---|---|
| 1 |  |  |  |  |  |  |

## 9. Result

Ready for the pilot: Yes / No

Open items:
