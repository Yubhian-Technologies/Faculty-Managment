---
paths:
  - "firestore.indexes.json"
  - "src/app/api/auth/employee-login/**"
  - "src/lib/supportingStaff/staffMobile*"
---

# Supporting Staff sign in with their Mobile No

- **Identity:** a Supporting Staff member signs in with their **Mobile No** (always), their Employee ID (if they have one) or their College Email (if they have one) - one password. Mobile No is **required and unique across ALL supporting staff of ALL colleges**; Employee ID and College Email are **optional** (`newStaffSchema.ts`, Add forms, import template `csvColumns.ts`). Faculty and students are unchanged (a staff number is compared only with other staff, never with `studentMobileKeys`).
- **Uniqueness** (`lib/supportingStaff/staffMobile.ts`): `staffMobileKeys/{10 digits}` = {collegeId, staffId, reservedAt}, claimed in a transaction BEFORE any login is made (Add `supporting-staff` POST, import - also refuses a number repeated in the file -, Create Login `[id]/login`, a changed number in `[id]` PATCH); given back if the write fails. A claim is live only while its record exists and still holds the number (pending claims 10 min), so delete / number change frees it with nothing to release. Stored value = the 10 digits.
- **Sign-in:** the login page sends a mobile-shaped identifier (`mobileFromIdentifier`, `staffLoginIdentity.ts` - digits only, never a Regd. No) straight to `api/auth/employee-login`, which resolves: staff Mobile No (claim -> record -> `userUid`, re-checking the record still holds it) -> faculty Employee ID -> staff Employee ID (collection-group query, needs the `supportingStaff.employeeId` field override in `firestore.indexes.json`; a staff ID shared by logins in two colleges matches nobody - they use their number). Password checked server-side, custom token back; same generic 401 for every miss. Forgot Password takes a Mobile No / staff Employee ID too and mails the College Email, else the record's personal email.
- **No College Email** -> the Auth user gets `staff.<staffDocId>@staff.internal` (`staffLoginEmailFor`; names the record, never the number, so a number change never touches Auth). Such a login can't gain a College Email later (PATCH 409); a College Email given at creation stays fixed as before.
- **Who changes the number:** College Office / HOD / Library on Edit Staff (changing it changes what they sign in with). The staff member's own edit (`supporting-staff/me` PATCH) refuses a changed number 403 `MOBILE_NOT_SELF_EDITABLE`; their edit page shows it read-only.
- **Existing staff:** `node scripts/backfill-staff-mobile-keys.mjs [--apply]` (dry run by default, `create()` only, reports blank / invalid / shared numbers) creates the claims for records saved before them - until it runs they sign in by email only. Deploy `firestore:indexes` for staff Employee ID sign-in. Tests `staffMobileLogin.route.test.ts`, `staffLoginIdentity.test.ts`.
- **Reset Password:** College Office > Supporting Staff (key icon), `supporting-staff/[id]/reset-password`: College / Admin groups only, plain `COLLEGE_STAFF` login with no active role seat; signs them out everywhere (`sessionsValidAfter`), audit `USER_PASSWORD_RESET`.
