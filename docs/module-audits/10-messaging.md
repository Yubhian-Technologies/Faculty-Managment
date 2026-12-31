# Module 10: Messaging - Audit Report

**Owner:** Rishi (`rishikakarla`)  
**Backup:** GurunadaRao (`GurunadaRao`)  
**Includes:** Parent WhatsApp messages, HOD WhatsApp notifications, popup banners

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 3 |
| API routes | 29 |
| Firestore collections used | 38 |
| Test files | 10 |
| Tests passed / failed / skipped | 89 / 0 / 0 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `rishikakarla` | 59% | 25 |
| `GurunadaRao` | 17% | 12 |
| `lakshmi-prasad-1` | 11% | 5 |
| `susmithareddy3112` | 6% | 5 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/college-office/popup-banners`](../../src/app/%28dashboard%29/college-office/popup-banners/page.tsx) |  |  |  |  |
| [`/hod/whatsapp`](../../src/app/%28dashboard%29/hod/whatsapp/page.tsx) |  |  |  |  |
| [`/principal/whatsapp`](../../src/app/%28dashboard%29/principal/whatsapp/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/admin/settings/whatsapp-mid-report/[collegeId]` | PUT |  |  |  |  |
| `/api/admin/settings/whatsapp-mid-report/[collegeId]/test` | POST |  |  |  |  |
| `/api/admin/settings/whatsapp-mid-report` | GET |  |  |  |  |
| `/api/admin/settings/whatsapp/colleges/[collegeId]` | PUT |  |  |  |  |
| `/api/admin/settings/whatsapp/colleges` | GET |  |  |  |  |
| `/api/admin/settings/whatsapp` | GET PUT |  |  |  |  |
| `/api/admin/settings/whatsapp/sports` | GET PUT |  |  |  |  |
| `/api/admin/settings/whatsapp/test/[messageId]` | GET |  |  |  |  |
| `/api/admin/settings/whatsapp/test` | POST |  |  |  |  |
| `/api/college/hod/whatsapp/automatic/[runId]` | GET |  |  |  |  |
| `/api/college/hod/whatsapp/automatic` | GET |  |  |  |  |
| `/api/college/hod/whatsapp/campaigns/[id]/refresh` | POST |  |  |  |  |
| `/api/college/hod/whatsapp/campaigns/[id]/retry` | POST |  |  |  |  |
| `/api/college/hod/whatsapp/campaigns/[id]` | GET |  |  |  |  |
| `/api/college/hod/whatsapp/campaigns/[id]/send` | POST |  |  |  |  |
| `/api/college/hod/whatsapp/campaigns` | GET POST |  |  |  |  |
| `/api/college/hod/whatsapp/options` | GET |  |  |  |  |
| `/api/college/hod/whatsapp/preview` | POST |  |  |  |  |
| `/api/college/notifications` | GET PATCH |  |  |  |  |
| `/api/college/popup-banners/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/popup-banners/active` | GET |  |  |  |  |
| `/api/college/popup-banners` | GET POST |  |  |  |  |
| `/api/college/settings/whatsapp-messages` | GET PUT |  |  |  |  |
| `/api/college/whatsapp/missing-numbers` | GET |  |  |  |  |
| `/api/college/whatsapp/runs/[runId]/refresh` | POST |  |  |  |  |
| `/api/college/whatsapp/runs/[runId]/retry` | POST |  |  |  |  |
| `/api/cron/whatsapp` | POST |  |  |  |  |
| `/api/email/send` | POST |  |  |  |  |
| `/api/status/whatsapp` | GET |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `attendanceRecords` |  |  |  |
| `auditLogs` |  |  |  |
| `colleges` |  |  |  |
| `courses` |  |  |  |
| `departments` |  |  |  |
| `facultyMembers` |  |  |  |
| `history` |  |  |  |
| `holidays` |  |  |  |
| `locations` |  |  |  |
| `messages` |  |  |  |
| `midMarksSheets` |  |  |  |
| `midTimetables` |  |  |  |
| `notifications` |  |  |  |
| `popupBanners` |  |  |  |
| `recipients` |  |  |  |
| `sections` |  |  |  |
| `semesterResultBatches` |  |  |  |
| `semesterResults` |  |  |  |
| `settings` |  |  |  |
| `specialFaculty` |  |  |  |
| `sportsCoachAssignments` |  |  |  |
| `sportsEnrollments` |  |  |  |
| `sportsGames` |  |  |  |
| `sportsReminderLogs` |  |  |  |
| `sportsSessions` |  |  |  |
| `studentAttendance` |  |  |  |
| `students` |  |  |  |
| `subjects` |  |  |  |
| `systemSettings` |  |  |  |
| `systemUsers` |  |  |  |
| `teachingAssignments` |  |  |  |
| `tests` |  |  |  |
| `users` |  |  |  |
| `whatsappCampaigns` |  |  |  |
| `whatsappMidReportClaims` |  |  |  |
| `whatsappRunGroups` |  |  |  |
| `whatsappRuns` |  |  |  |
| `whatsappStreakAlerts` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/lib/popupBanners/rules.test.ts` | 5 | 0 | 0 |
| `src/lib/status/whatsappStats.test.ts` | 5 | 0 | 0 |
| `src/lib/whatsapp/collegeSummary.test.ts` | 8 | 0 | 0 |
| `src/lib/whatsapp/midReport.test.ts` | 18 | 0 | 0 |
| `src/lib/whatsapp/midReportConfig.test.ts` | 14 | 0 | 0 |
| `src/lib/whatsapp/missingNumbers.test.ts` | 5 | 0 | 0 |
| `src/lib/whatsapp/rules.test.ts` | 21 | 0 | 0 |
| `src/lib/whatsapp/runGroups.test.ts` | 1 | 0 | 0 |
| `src/lib/whatsapp/singleSend.test.ts` | 3 | 0 | 0 |
| `src/lib/whatsapp/treeex.test.ts` | 9 | 0 | 0 |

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
