---
paths:
  - "src/lib/leave/otherGrant*"
  - "src/lib/leave/longLeaveReplacement*"
  - "src/app/api/leave/other-grants/**"
  - "src/app/api/leave/long-leave/**"
  - "src/app/api/leave/replacements/**"
  - "src/components/leave/OtherLeaveGrants.tsx"
  - "src/components/leave/LongLeaveReplacements.tsx"
  - "src/components/leave/ReplacementActions.tsx"
---

# HOD-enabled "Other" leave and long-leave replacement

- **Switch:** Super Admin > Colleges > <college> > Features "HOD-Enabled Leave Types" (`settings/otherLeaveGrants {enabled}`, 60 s cache), OFF by default. Off = plain "Other" as before. On = "Other" needs a grant (`POST api/leave/applications` refuses without `otherGrantId`).
- **Types:** Maternity, Family Planning, Quarantine, Extraordinary, Compensatory, Leave Not Due, Sabbatical Leave (`OtherLeaveCategory`). Underneath it is still an "Other" request: no new leave codes, no balances.
- **Grant** (`colleges/{c}/otherLeaveGrants`): HOD for own department (never self), Principal for anyone, VP for anyone but self. It names the person and the leave type only, never dates: the person chooses the dates when applying (at most 2 years), and the grant stays open until it is applied for or withdrawn. A `fromDate` / `toDate` left on an older grant is ignored. One live request per grant, derived from the requests (`otherGrantId`), checked again inside the create transaction. Maternity: female with 1 completed year, checked at grant and at apply.
- **Category** stays off the request (`otherLeaveCategories/{requestId}`, written at apply); approvals list adds `grantCategory`, which prefills the Principal's pick.
- **Approval** unchanged: HOD marks paid / unpaid and forwards; Principal / VP decides.
- **Long leave = over 15 calendar days** (`isLongLeave` on the request): no per-period substitutes. HOD picks a replacement per teaching assignment (own department) on Leave Approvals; `colleges/{c}/longLeaveReplacements/{requestId}_{assignmentId}`.
- **Timetable In-charge** (or HOD / Principal) applies it from the day before the leave, only once approved and with no clash for the replacement (clashes are listed; periods are moved in the timetable editor). Apply = `replaceAssignmentFaculty` with `keepHistory: true`: earlier attendance stays with whoever marked it; timetable, draft, lab set-up and marks sheets move.
- **Hand Back** (after the leave, on revoke, or early) is the same move in reverse. It is a button, never automatic.
- Because Missed Classes follow the timetable slot's faculty, an unposted class from before the move shows under the replacement until the hand back.
- **Not built:** day limits per type are not enforced; days are counted as working days (not calendar days); Functional Unit heads and Management (for a Principal) cannot enable a type.
- Tests: `lib/leave/otherGrantRules.test.ts`, `lib/leave/longLeaveReplacement.test.ts`.
