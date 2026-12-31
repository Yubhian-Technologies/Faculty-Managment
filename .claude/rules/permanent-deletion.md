---
paths:
  - "src/lib/deletion/**"
  - "src/lib/people/**"
  - "src/components/deletion/**"
  - "src/app/api/college/permanent-deletion/**"
  - "src/app/api/cron/deleted-records-purge/**"
---

# Permanent Deletion (students, faculty, supporting staff; 30-day backup)

- **The only way to delete these records.** `api/college/permanent-deletion` (GET backup list, POST delete, PATCH restore; Principal, VP, College Office, HOD for own department), card `components/deletion/PermanentDeletionCard.tsx` on the list pages. Reason + typed DELETE required. The dialog loads its own list (`GET ?view=people&kind=`, everyone the user may delete) only when opened; never feed it a page's rows or ticks. No per-row delete buttons and no DELETE handlers on the record routes.
- **What is affected** is shown before Delete is offered (`GET ?view=impact&kind=&ids=`, `lib/deletion/impact.ts`, read only, 100 ids a request): refusals, logins switched off / kept, and for students the records erased or kept. A new collection worth telling the user about goes in `STUDENT_RELATED`.
- **Delete moves** the record to `colleges/{c}/deletedRecords/{kind}_{id}` (`lib/deletion/core.ts`): login disabled, Employee ID / Mobile No / Regd. No claims marked `held` (stay taken), subcollections stay in place. Restore puts it back exactly (a student whose section is gone comes back Unassigned).
- **Blockers:** faculty / staff still linked (`lib/people/blockers.ts`; a Test college may override); students with a library book out or a fee refund pending (`lib/deletion/studentRules.ts`).
- **Purge** (`lib/deletion/purge.ts`, `POST /api/cron/deleted-records-purge`, function `deletedRecordsPurgeSweep`, 03:00 IST, deploy by hand): PENDING -> PURGING -> PURGED, repeatable, restore refused once purging. The backup document stays with no personal data.
- **What is erased:** `lib/deletion/cleaners.ts` - `ERASE`, `KEEP` (the college's books) and `NOT_YET_ERASED` (still holds student data; write a cleaner before moving one to ERASE). `cleaners.inventory.test.ts` fails on an unclassified collection.
- **Not done yet:** clearing a Test college's overridden faculty links at purge; immediate purge for Test colleges.
- **Hide per role:** Super Admin > college > Navigation Visibility > Features > Permanent Deletion (`PERMANENT_DELETION_KEY` in `settings/navVisibility.hiddenItems`, `lib/deletion/visibility.ts`); the card disappears and every handler of the route answers 403.
