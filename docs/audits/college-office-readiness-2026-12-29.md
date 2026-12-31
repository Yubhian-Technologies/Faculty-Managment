# College Office readiness (29/12/2026)

## Verdict

**Not ready for production.** Fix findings 1 to 3 before release. Fix 4 too if office units will have Technical staff.

## What was checked

- **Read in detail:** College Office faculty list, faculty create / edit / delete and import guards, supporting staff create / edit / delete, designations, faculty groups, monthly attendance.
- **Swept only:** all 81 College Office pages were traced to the 225 API routes they reach, to look for missing guards. This is a text search, not a review of each page.
- **Not reviewed in detail:** students, fees, payroll, hiring, budget, leave, timings, holidays, documents and the other office pages.
- **Not done:** no testing in a browser or against live data. Findings come from reading the code.
- **Tests:** 8604 passed, 3 failed, 522 skipped (emulator tests). Type check: no errors in source. Lint not run.

## Findings

### 1. Critical: an edit can point a record at another person's login, and delete then removes that login

- `PATCH college/supporting-staff/[id]` stores any `userUid` sent to it (`route.ts`, `stringFields`). Allowed roles: College Office, HOD, Library, Principal, Vice Principal.
- `DELETE` on the same record then deletes `users/{uid}`, `systemUsers/{uid}` and the sign-in account of that uid.
- So a College Office user, with a crafted request, can delete the Principal's account or a platform-wide account. The screens never send `userUid`.
- `PATCH college/faculty/[id]` has the same gap for HOD, Principal and Vice Principal (it strips `userUid` for the College Office only).
- **Fix:** remove `userUid` from both edit routes.

### 2. High: monthly attendance can erase real check-ins

- A working day with nothing recorded is saved as Present, including today.
- The person can still check in afterwards when they check in themselves (Office-Only Faculty, or a college with the Faculty groups switch off). The check-in is merged into the office record, which keeps its `officeUpload` tag.
- The next save of that month then treats the record as office-written and overwrites it (`lib/faculty/monthlyUpload.ts`, line 281 onwards). Check-in time, check-out time and location are lost, even if only another day was changed.
- With the switch off, saving also marks Present for people who have not checked in at all. The warning for this is on the Upload Excel tab only, not on Mark Attendance.
- **Fix:** treat a record with `checkIn` as the person's own record, and warn or block on the grid when the switch is off.

### 3. High: deactivating a designation locks the records that use it

- Every faculty edit sends the current designation, and the server accepts active designations only (`lib/designations/validate.ts`, line 24). Supporting staff edit does the same.
- After a designation is deactivated, saving any field for those people is refused. Old codes missing from the list behave the same.
- The delete screen tells the user to "Deactivate it instead", which leads straight into this. Faculty with Promotion History are not affected.
- **Fix:** validate the designation only when it changes.

### 4. High: new Technical designations cannot be used in office units

- A Technical designation must name at least one academic department. Office units (Library, Exam Cell, IQAC) cannot be picked.
- Technical staff must have a designation, and the server checks it against the unit. So the College Office cannot add a Technical person to an office unit with any newly created designation.
- **Fix:** offer office units in the designation's department list.

### 5. Medium: any HOD can change any department's Technical designations

The designation edit and delete routes check the role only, not the HOD's departments.

### 6. Medium: resigned or retired supporting staff keep full access

Read-only access applies to faculty and students only. Changing a staff member's status does not limit or disable their login.

### 7. Medium: a failed monthly save can leave leave balances wrong

Balance changes and leave requests are written one after another, not together. An error part way leaves earlier people saved, possibly a balance used with no request, and no audit entry.

### 8. Low

- A designation in use cannot be renamed, so a spelling mistake stays.
- A grid save of more than 500 people is refused with a message about "a file".
- The College Office cannot add Faculty or Technical designations, though it adds College and Admin faculty and Technical staff.

## Flexibility

| Item | Can the college change it? |
| --- | --- |
| Faculty groups (Department, College, Admin) | No. Fixed, worked out from Employee Category and the Office-Only mark. |
| Faculty Employee Category (9 values) | No. A new one needs a code change. |
| Supporting staff Employee Category (Regular, Voucher) | No. |
| Designations | Partly. Add, deactivate, delete when unused. No rename when in use. College Office manages Non-Technical only. |
| Office Units | Yes, up to 30 beside the built-in ones. |

## CI

`officeCorrection.patch.test.ts` fails 3 tests. Its record is dated 07/10/2026 and the edit window for that date has closed, so it now gets 403. The test and its route are the same as on `main`.

## Suggested order

1. Finding 1.
2. Findings 2 and 3.
3. The failing test, so CI is green.
4. Finding 4, then 5 to 7.
5. A browser walk-through of the office menu on a test college.
