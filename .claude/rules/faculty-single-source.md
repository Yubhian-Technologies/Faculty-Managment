---
paths:
  - "src/app/api/admin/users/**"
  - "src/lib/faculty/singleSource*"
---

# Feature switch: faculty single source of truth

`FACULTY_SINGLE_SOURCE_COLLEGES` = comma-separated college ids. **Empty/unset = OFF for everyone** (the default; the other colleges stay byte-identical).

- **Model:** a faculty member's details live on the `facultyMembers` record; the login (`users`) is identity/access plus a derived mirror (`name`, `profilePhotoUrl`, ...). Never add a faculty-owned field to `users`.
- **What it does (listed colleges only):** (1) the Super-Admin user list/detail (`api/admin/users`, `[uid]`) and the college `users/[uid]` GET show the faculty record's value where it is non-empty (`mergeFacultyWithLogin` in `src/lib/faculty/singleSource.ts`; identity/access fields stay the login's; nothing is hidden when the faculty value is blank); (2) `users/me` PATCH (callers who hold the Faculty role, not Principal/VP) and `users/[uid]` PATCH refuse **409 `FACULTY_RECORD_IS_SOURCE`**, before any write, when the body carries profile content (personal details, `academicProfile`) or a *changed* name/employee id/mobile for a faculty-linked person - nothing is changed; (3) `faculty/me` GET adds `editViaFacultyRecord` and the shared My Profile edit page (`MyProfileModuleEditPage`) and Principal's staff module edit page then save to the faculty record (`faculty/me` / `faculty/[id]` PATCH, section-scoped) instead. **No new permission is granted** - the same callers use routes they already could.
- **Keep in step:** `FACULTY_PERSONAL_KEYS` must list every key `buildPersonalDetailsUpdate` can write (a unit test enforces it).
- **Cost:** unlisted colleges: zero extra reads. Listed: one `facultyMembers` lookup only on a guarded login-side write.
- **Switching OFF:** remove the id and restart; nothing stored needs undoing (the guard never deleted or rewrote anything; a login's own copy of a profile, if one ever existed, is still stored).
