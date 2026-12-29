---
paths:
  - "src/lib/cells/**"
  - "src/components/cells/**"
  - "src/app/api/college/cells/**"
  - "src/app/api/college/student/cells/**"
---

> **Naming:** on screen a "cell" is a **Forum** and the menu is **Event Management** (students: **Event Registration**). Code, routes (`/cells`), Firestore collections and approval kinds keep the original `cell` name. New user-facing text must say Forum.

# Cells under the Statutory Body (formation, coordinators, events, registration)

- **Model** (`src/lib/cells`): one implicit **Statutory Body** per college (a constant label, no setup). A **cell** (IIC, GDG, VSSC ...) is `colleges/{c}/cells/{id}`; its id is the id of the formation request, so an approval retry creates nothing twice. **Coordinators** are `cellCoordinators/{cellId}__{facultyId}` (kept `active: false` when removed); one department can have several. The Faculty Head cannot be a coordinator (their own event would wait for their own decision).
- **Two approval kinds** on the shared engine: `CELL_FORMATION` (requester's HOD, then Principal; `afterApproved` creates the cell with the requester as Faculty Head) and `CELL_EVENT` (department event: **Faculty Head, then HOD**, raised by a coordinator and filed under their department; whole-college event: **Principal only**, raised by the Faculty Head, scope `COLLEGE`). `HEAD` stage scope = the cell id (`HEAD|<cellId>`). The **Principal never decides a department event**: told when it is raised and when it is approved (`CELL_EVENT_FYI`), sees it view only. Nobody decides their own request (`rules.ts canDecideStage`).
- **Who raises what is read on the server** (`service.raiseCellEvent`): a coordinator can only raise a DEPARTMENT event for their own department; the Head only a COLLEGE event. The browser never names an approver or a department.
- **Event form** (`CellEventForm`): tabs Details, Schedule, Media, Content, Eligibility, Officials, FAQs, Rules; a department event's audience is its own department.
- **Registration** (`registration.ts`, `registrationService.ts`): after approval the one who raised the event (or the Head) saves `cellEventForms/{eventId}` (questions, which identity fields to collect, `publishAt`, `closeAt`, seats); it must close before the event ends. **Open / scheduled / closed is read from the clock** (`formState`, IST keys), never stored, except `closed` (closed early). Students (`/student/cells`, `api/college/student/cells`) are resolved from the login; name, email, regd. no, branch, year, section and mobile come from the student record (`profileOf`) and are shown read-only; only the extra questions are answered (`cleanAnswers`). One registration per student (`{eventId}__{studentId}`); seats are held in a transaction with `registeredCount`; answers can be changed until it closes.
- **Telling the audience:** `announce` (once per form, claimed in a transaction on `publishedNotifiedAt`) runs when a form is saved already open and from `api/cron/cell-forms-publish` (scheduled every 15 min by `functions/` `cellFormsPublishSweep`, deployed by hand with the other functions).
- **Menus:** Faculty / HOD / Principal and Vice Principal > Cells; Students > Cell Events. Tests `lib/cells/rules.test.ts`, `lib/cells/registration.test.ts`.

## Who sees an approved event (overview)

- Whole-college event: every faculty member, HOD, the Principal / Vice Principal, and students of its years / departments. Department event: that department's faculty, **every** HOD, the Principal / Vice Principal, the forum's Head and coordinators, and students of its audience. Events still waiting for a decision stay with the people in their approval route.
- Staff: `listCellEvents(view "published")` (scopes = departments the person belongs to + `COLLEGE`; HOD / Principal = all) and `canViewCellEvent` → `sawApproved`. Students: `listEventsForStudent` / `studentEventOverview` (facts only, never the approval trail), `GET api/college/student/cells?view=all`.
- UI: `EventOverview` (shared full overview dialog), `EventListCard` (row card, `onView`), student page `StudentCells`.

## Design

The module follows DESIGN.md (blue `primary` as the only accent, tinted status badges from `eventStatus.tsx`, `rounded-xl` cards, no gradients or hover shadows). The one exception is the registration form's own theme colours (`formTheme.ts`): they are per-form content, like a Google Form, not app chrome.

## Event attendance

- `Registration.attendance` {status PRESENT | LATE | ABSENT, markedAt, markedByUid, markedByName, remark?}; none = Not Marked. A legacy `checkedInAt` with no record reads as Present (`attendanceOf`); `checkedInAt` is kept for Present / Late. Counts: `attendanceSummary` (percent = present + late of registered).
- `markAttendance` (`registrationService.ts`, PATCH `api/college/cells/events/[id]/registrations` `{entries:[{studentId,status|null,remark?}]}`, up to 500): only the one who raised the event or the forum's Head, only from the event's start time (no end limit, so a finished event can still be completed or corrected). Audit `CELL_EVENT_ATTENDANCE_MARKED`. UI: Registrations and Attendance dialog (also opened from History).
- **Who sees the registrations and attendance (view only):** the one who raised the event and the forum's Head (who also mark), the Principal / Vice Principal, and an HOD (of the event's department; any HOD for a whole-college event) - `canSeeRegistrations` in `registrationService.ts`; `GET .../registrations` returns `canMark`, `GET api/college/cells/forms?view=overseen` lists their forms. Marking and closing stay with the first two.
- **Coordinators:** a department's Faculty Coordinator of the forum sees and marks attendance of THEIR department's students only (`registrationAccess`: `branches`, matched to the registrant's branch) - in a whole-college event, and in a department event of their own department. They cannot edit the form or close registration (`canManage`); the Head and the one who raised the event do everything for every student. `listMyForms` includes the coordinator's forms.
