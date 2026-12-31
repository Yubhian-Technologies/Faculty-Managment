# Plan: Work Adjustments in Office Unit Leave

Status: proposed, not built. Date: 31/12/2026.

## Goal

When a member of an office unit applies for leave, their work is handed to other members of the same unit, day by day. A long leave can be split between several people. In the Library, the person covering also takes the check-in time of the person on leave.

## What exists today

- Unit staff may name **one** colleague from their own unit, and it is **optional**. The colleague accepts before approval.
- Each unit can have shifts (name, start, end, grace) and a list of who is on which shift.
- Each unit has a leave approver: Unit Head, College Office or Principal.
- Timings are worked out per person, **not per date**, so a one-day change of check-in time is not possible yet.

## Proposed flow

1. The person applies for leave and picks dates.
2. Under **Work Adjustments** they add one or more rows: From, To, Colleague.
3. Each colleague gets a request and accepts or declines.
4. A declined row goes back to the applicant, who picks someone else. Accepted rows stay.
5. When every row is accepted, the request reaches the approver (in the Library, the Librarian).
6. On approval the adjustments take effect. In the Library, each covering person's check-in time changes for their dates only.

## Rules

| Rule | Proposal |
|---|---|
| Who can cover | Active members of the same unit who are not on leave on those dates |
| Coverage | Every working day of the leave has exactly one person; no gaps, no overlaps |
| Holidays and Sundays | Need no cover |
| Half day | One cover for that half |
| One person, two leaves | A person cannot cover two colleagues with different timings on the same day |
| Cancel, shorten or revoke | Adjustments and changed timings are removed for the days no longer on leave |
| Change after approval | The approver can replace a covering person; the new person must accept |
| Nobody available | The applicant states why; the approver may approve without cover |

## Settings (per unit)

| Setting | Library | Other units |
|---|---|---|
| Work adjustments required with leave | On | On |
| Covering person takes the leave person's timings | On | Off |
| Leave approver | Unit Head (the Librarian) | As set for the unit |

## Build phases

1. **Settings and data.** The two new unit settings, and a list of adjustment rows on the leave request.
2. **Apply and accept.** The rows on the leave form, the availability check, accept and decline, notifications.
3. **Approval.** The approver sees who covers which dates; reassign; cancel, shorten and revoke clean-up.
4. **Library timings.** A dated timing override per person, used by check-in, check-out, early check-out, late marking, attendance correction and import.
5. **Views.** "My Cover Duties" for members, and a unit calendar of leave and cover for the head.
6. **Tests.** Emulator tests for split cover, decline and reassign, partial cancel, and check-in on a covered day.

Phase 4 carries the most risk, because it changes how late arrival is judged.

## Before switching it on

- **VIT Library** sends leave to the Principal. Change its approver to Unit Head.
- **VWU** has no unit settings saved. Set the Library head and the shifts.
- **Small units** (for example STI Hub with one member) cannot provide cover; turn the requirement off for them.
- **Admin group staff** cannot apply for leave while the faculty groups switch is on, so this does not reach them.

## Questions to decide

1. Is taking the leave person's check-in time only for the Library? (Assumed: yes.)
2. Does the covering person also take the leave person's **end time**? (Assumed: yes, so the working hours stay the same length.)
3. Is cover required for every leave type, including sick leave applied after the day? (Assumed: not for leave already past.)
4. Do short permissions need cover? (Assumed: no.)
5. Should the College Office unit follow this too? It has more than 20 members at each college.
