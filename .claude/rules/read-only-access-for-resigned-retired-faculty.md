---
paths:
  - "src/app/api/auth/session/**"
  - "src/app/api/routeGuards*"
  - "src/lib/auth/liveRoles*"
  - "src/lib/auth/readOnlyAccess*"
  - "src/lib/auth/readOnlyFacultyLookup*"
  - "src/lib/faculty/vacateSeatsOnExit*"
  - "src/lib/roles/seatEligibility*"
---

# Read-only access for RESIGNED / RETIRED faculty (every college, no switch)

There is **no env switch** (the old `READ_ONLY_FACULTY_COLLEGES` is gone and ignored): it applies to every college.

- **What it does:** a login (role `PANEL_MEMBER`, `HOD` or `DEPARTMENT_OFFICE`) linked to a faculty record whose `facultyMembers.status` is `RESIGNED`/`RETIRED` still signs in (account, role, `isActive`, Firebase Auth are never touched) but is **read-only**: it may only GET its own profile/history (the allow-list in `src/lib/auth/readOnlyAccess.ts`); every write and every other read is denied (401), and it holds no seat authority. State is **derived from `facultyMembers.status`** - nothing is stored on `users`; setting the status back to a non-exited value restores access (it never restores a vacated seat).
- **UI:** `useReadOnlyAccess()` hides every control that changes something - My Profile (Edit Details, photo upload/delete, Change Password), section Edit buttons, attendance check-in/out/face registration, leave Apply/Edit/Cancel/proof upload, notification "mark as read", and the menu entries they can't open. `ReadOnlyAccessGate` blocks `/edit` and other write URLs. `authStore.setUser` never drops the flag when a caller replaces the user with a copy that doesn't mention it (`useAuth` states it explicitly, true/false, after each session answer). Hiding is cosmetic - the API guards are the enforcement. Change Password is a client-side Firebase call, so it can only be hidden, not API-blocked.
- **How it works:** `src/proxy.ts` stamps `x-fms-method`/`x-fms-path` on every `/api` request (always overwriting the client's); `src/lib/auth/liveRoles.ts` applies the rule after its 20 s cache; `/api/auth/session` returns a derived `readOnlyAccess` flag for the UI (`ReadOnlyAccessGate`). No protected file is involved.
- **Related behaviour:** saving a faculty member who is RESIGNED/RETIRED vacates the seats they hold (`src/lib/faculty/vacateSeatsOnExit.ts`, retried on every later save; outcome in `facultyMembers.seatVacateStatus`); `assignSeat` and the Department Office route refuse to give a seat to an exited person (`src/lib/roles/seatEligibility.ts`).
- **Cost:** one extra single-document query per faculty-capable login per 20 s window (`facultyMembers.where("userUid","==",uid).limit(1)`), plus one at sign-in. Other roles pay nothing. If that lookup fails, writes are denied (reads carry on).
- **Reinstating:** set the status back to a non-exited value - access returns within 20 s. Nothing is stored on `users`, and a vacated seat is never auto-restored.
- **Safety net:** `src/app/api/routeGuards.inventory.test.ts` fails if a new mutating API route has no role guard (so it could never be denied to a read-only person) and proves every guarded mutating route denies a RESIGNED/RETIRED login.
- **Pickers:** the Department Office, Sub-HOD, Role Assignments (Assign) and Leave Handover pickers leave out RESIGNED/RETIRED people (`exitedFacultyUids` in `src/lib/auth/readOnlyFacultyLookup.ts`; `users` / `role-seats` GET add an additive `facultyExited` flag, the two leave pickers filter server-side). Stored records, historical handovers and the other pickers are untouched.
