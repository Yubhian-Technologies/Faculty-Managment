# Codebase Cleanup Audit

Date: 20/12/2026. Branch: `feature/hod-manage-subjects`. Scope: whole repository.
**Nothing was deleted or changed.** This report lists candidates. Every deletion should be done on a branch and checked with `npx tsc --noEmit`, `npm run lint`, `npm test` and `npm run build`.

## 1. Summary

| Area | Finding | Size | Confidence |
|---|---|---|---|
| Personal data in git | `scratch/` holds two faculty dumps (266 records each: name, email, phone, employee ID) | 356 KB, 2 files | Certain |
| Unused source modules | 25 files nothing imports | 2,140 lines | High (see section 3) |
| Modules used only by tests | 13 files (plus 5 test helpers, which are fine) | 997 lines | Medium |
| Unused dependencies | 12 packages with zero references | 12 of 62 | High |
| One-off scripts | about 20 of 58 files in `scripts/` target one college or one fix | n/a | Needs your confirmation |
| Dev notes and logs in git | `work/` (4 files), root `Student_Module_User_Manual.docx` | about 40 KB, 550 KB | High |
| Large assets | 2 PNGs of 1.4 MB and 1.2 MB | 2.6 MB | High (optimise, don't delete) |
| Project notes not in git | `.claude/rules/` (80 files) and `docs/audits`, `docs/data` | n/a | Certain |

Repository: 4,336 tracked files, 52.9 MiB packed. 4,214 source files in `src/`, 867 API routes, 927 pages, 674 unit tests.

## 2. Fix first (privacy and loss risk)

1. **`scratch/faculty_dump.json` and `scratch/faculty_dept_dump.json`.** Each has 266 faculty records with name, email, phone and employee ID, and the second adds legal and PAN names. They were committed in the 27/09/2026 and 05/10/2026 commits. Your own `AGENTS.md` says `scratch/` was removed on 28/09/2026 and must not be re-committed. Nothing in the code references the folder.
   - Remove them from the working tree and add `scratch/` to `.gitignore`.
   - Removing them only affects new commits. The data stays in git history and in any clone or fork. If the repository is hosted anywhere shared, decide whether to purge history (`git filter-repo`) and tell whoever owns data protection for the college.
2. **`.claude/rules/` is not in git.** `CLAUDE.md` points to about 80 feature notes there, and only 1 file under `.claude` is tracked. A fresh clone gets an index with dead links, and a disk failure would lose them. Commit the folder.
3. **`docs/audits/` and `docs/data/` are untracked.** They hold audit reports about subjects and college data, plus `RECIEPT.pdf` (misspelt). Decide whether they belong in git, and rename the PDF.
4. **`.gitignore` contains a stray line.** A pasted `https://file+.vscode-resource...Screenshot...png` URL. Remove it.

## 3. Unused source files (25 files, 2,140 lines)

Method: an import graph of `src/` built from Next entry points (`page`, `layout`, `route`, `loading`, `error`, `proxy`, `instrumentation`) with the `@/` alias and relative paths resolved. A file was listed only if no file imports it, and I then searched the repo for its name to rule out other uses.

Confirmed: nothing imports them and the name appears nowhere else.

| File | Lines | Note |
|---|---|---|
| `components/attendance/StudentAttendanceByStudentView.tsx` | 110 | |
| `components/certifications/CertificateProgress.tsx` | 81 | The three `certifications/` files are a closed cluster. The live `RequestForm` and `RequestList` are in `meetings/` and `studentPermissions/`. |
| `components/certifications/RequestForm.tsx` | 154 | |
| `components/certifications/RequestList.tsx` | 87 | |
| `components/college/CollegeBrandingDashboardCard.tsx` | 374 | Duplicate of `CollegeLogoSettingsCard` behaviour |
| `components/dashboard/MidPaperBanner.tsx` | 43 | |
| `components/faculty/AcademicProfileFields.tsx` | 448 | Only comments mention it. Replaced by `AcademicProfileModuleFields`. |
| `components/landing/useCountUp.ts` | 30 | |
| `components/mentoring/record/MeetingsHistory.tsx` | 41 | |
| `components/shared/GoogleFilterChips.tsx` | 70 | |
| `components/shared/SectionCard.tsx` | 38 | |
| `components/shared/StepIndicator.tsx` | 56 | |
| `components/students/dashboard/ClassChanges.tsx` | 102 | The API route `student/me/class-changes` may now have no caller (see section 7). |
| `components/supportingStaff/SupportingStaffProfileFields.tsx` | 89 | The type of the same name in `types/` is a different thing and stays. |
| `components/timetable/FacultyTimetableSheet.tsx` | 115 | |
| `components/timetable/SubjectColorPicker.tsx` | 80 | |
| `lib/timetable/highlightColors.ts` | 23 | Used only by `SubjectColorPicker` |
| `hooks/useAssignedModules.ts` | 39 | |
| `hooks/useMovieShowsAccess.ts` | 17 | A theatre feature hook. Confirm the feature is dropped before deleting. |
| `hooks/useRole.ts` | 23 | |
| `lib/circular/index.ts` | 3 | Unused barrel file. Callers import `circular/service` directly. |
| `lib/roles/officeRoles.ts` | 28 | Only `AGENTS.md` mentions it, as prose. |
| `lib/studentAttendance/absentReport.ts` | 24 | |
| `lib/studentAttendance/exportCsv.ts` | 33 | A different `supportingStaff/exportCsv.ts` is the used one. |
| `lib/students/lifecycleEvents.ts` | 32 | The Detained and Discontinued feature uses a `lifecycleEvents` collection by string. This helper may be a planned feature. Check its note before deleting. |

Keep: `types/mammoth.d.ts` (loaded by TypeScript, not by imports).

## 4. Modules used only by tests (13 files, 997 lines)

Their tests pass, but no screen or route uses them. Either the feature was dropped (delete the module and its test) or it was never wired (finish it). Check each against `.claude/rules` first.

`lib/college/semesterOptions.ts`, `lib/departments/sectionCodeRename.ts` (also used by `scripts/rename-sections-to-dept-code.mjs`), `lib/departments/timetablePick.ts`, `lib/faculty/exportStaffCsv.ts`, `lib/faculty/mobileNoMigration.ts`, `lib/faculty/staffCsvColumns.ts`, `lib/gatePasses/memoryStore.ts`, `lib/gatePasses/storeContract.ts`, `lib/http/apiFetch.ts`, `lib/location/staffDepartments.ts`, `lib/students/loginErrors.ts`, `lib/timetable/hoursMatch.ts`, `lib/timetable/slotQueries.ts`.

The test helpers (`test-support/*`, `*.testutil.ts`) are legitimate and stay.

## 5. Unused dependencies (12)

No import or config reference found for any of these. Remove with `npm uninstall`, then run the build.

| Package | Type |
|---|---|
| `@radix-ui/react-alert-dialog`, `react-avatar`, `react-collapsible`, `react-progress`, `react-scroll-area`, `react-separator`, `react-tabs`, `react-tooltip` | dependency (8) |
| `browser-image-compression` | dependency |
| `cheerio` | dependency |
| `date-fns` | dependency |
| `react-day-picker` | dependency |

`@types/*` packages are type-only and always implicit, so they were not counted. The lock file lists 1,009 packages, so removing these also shrinks installs and audit noise.

## 6. Debris and one-off files

| Item | Finding | Suggested action |
|---|---|---|
| `work/` (4 `.md` files: WhatsApp change logs, a dated note, a task summary) | Developer notes in git. `AGENTS.md` says not to commit one-off reports. | Delete or move out of the repo |
| `Student_Module_User_Manual.docx` (repo root) | A binary manual in the root. `.gitignore` ignores `.docx` only under `docs/`. | Move to `docs/user-manuals/` or out of git |
| `docs/*.pdf` (6 files, about 1.8 MB) | Generated role-flow and manual PDFs | Keep only if they are the source of record. Otherwise regenerate on demand. |
| `.freebuff/project-id` | Tracked, already deleted in your working tree | Commit the deletion |
| `scripts/` (58 files) | About 20 are one-off fixes for one college or one date, for example `fix-yec-*`, `fix-civil-*`, `backfill-*-vwu`, `link-csbs-under-it`, `move-csbs-faculty-to-it`, `migrate-postdoc-*`, `apply-phd-honorific`, `delete-subject-syllabus`. | If already run in production, move to `scripts/archive/` or delete. Keep `bootstrap-admin`, `create-admin`, `attendance-tally` and the audit scripts you still use. |
| `public/sample_subjects_import.xlsx` | Not referenced anywhere in `src/` | Confirm no link points to `/sample_subjects_import.xlsx`, then delete |
| `public/about-team-illustration.png` (1.4 MB), `public/institutions/vwu.png` (1.2 MB) | Used, but large | Convert to WebP or resize. Do not delete. |
| `.git/objects/50/tmp_obj_*` | Git reports a leftover temp object ("garbage found") | `git gc --prune=now` |
| `.archify/` | Diagram output I generated earlier in this session | Delete, or add to `.gitignore` |
| `docs/` PDFs and HTML manuals | Class representative manual exists as PDF and HTML | Keep one |

## 7. Code hygiene counts (non-test `src`)

| Pattern | Count | Comment |
|---|---|---|
| `console.log` | 1 | Fine |
| `debugger` | 0 | |
| `@ts-ignore` / `@ts-expect-error` | 0 | Good |
| `TODO` / `FIXME` / `HACK` | 34 | Triage into issues or delete |
| `eslint-disable` | 181 | High. Review the most common rule being disabled. |

## 8. API routes with no static caller (leads only, do not delete from this)

A text search found no caller for 34 of 867 routes, for example `certificate-config/*`, `certificate-requests/{batch,bulk-clear,overview}`, `student-permissions/{config,options,student-lookup}`, `meetings/{config,people}`, `fees/import/{receipts,debit-notes}`, `hod/team-stats`, `student/me/class-changes`. **This list is unreliable**: it wrongly includes `attendance/check-in`, which is called through a URL built from a variable. Many of these are probably called the same way, or by crons and webhooks. Verify each by hand or with a coverage run before touching any.

## 9. Not covered by this audit

- Unused exports inside files that are imported (a tool such as `knip` would find them).
- Unused CSS classes, i18n strings, Firestore collections and indexes.
- Duplicate logic across the three self-attendance pages and similar copies.
- Dead branches behind college switches that are off everywhere.
- Git history size (52.9 MiB pack is moderate).
- Whether the one-off scripts have already run in production.

## 10. Suggested order

1. Remove `scratch/`, ignore it, and decide about history (section 2).
2. Commit `.claude/rules/` and settle `docs/audits` and `docs/data`.
3. Delete the 25 unused files on one branch (section 3). Run `tsc`, lint, tests and build.
4. Uninstall the 12 packages (section 5). Rebuild.
5. Decide on the 13 test-only modules (section 4).
6. Archive or remove one-off scripts and `work/` (section 6).
7. Optimise the two large PNGs.
8. Triage the 34 TODOs and the 181 lint disables over time.

Expected effect: about 2,100 fewer lines of source, 12 fewer dependencies, a smaller bundle only if the unused components were bundled (they are not imported, so the bundle probably does not change), and a repository with no personal data in its working tree.
