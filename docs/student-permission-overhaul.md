# Student Permission module: architecture, migration, tests and demo

## 1. Layers

| Concern | Where |
|---|---|
| HTTP, auth, role guards | `app/api/college/student-permissions/**` |
| Use cases (create, decide, edit, send back, revoke, register) | `lib/studentPermissions/{create,service,edit,register}.ts` |
| Rules (pure, unit tested) | `rules.ts`, `editRules.ts`, `decisionRules.ts`, `revokeCutoff.ts` |
| Approval workflow | `lib/approvals` (engine) + `studentPermissions/kind.ts` |
| Persistence | `lib/approvals/{ports,firestoreStore,memoryStore}.ts` |
| Query filters | `specs.ts`, `scoping.ts`, `paging.ts` |
| Audit | `audit.ts` |
| UI | `components/studentPermissions/**` |

## 2. SOLID and patterns

- **Single responsibility:** validation, decision rights, query composition, audit and notifications are separate files.
- **Open / closed:** a new view is a new combination of specs; a new approval level is a stage in `types.ts` plus its branch in `kind.ts`. The engine does not change.
- **Liskov:** the Firestore and in-memory stores implement the same `ApprovalStore` port.
- **Interface segregation / dependency inversion:** the engine depends on the `ApprovalStore` port and the `ApprovalKind` contract, not on Firestore.
- **Patterns:** Specification (filters as data), Repository (the store), Strategy (the approval kind), append-only log (audit).

## 3. Behaviour

- **Scoping:** every list is answered by indexed queries with a cursor (50 per page, maximum 100). An HOD gets their department's students; Principal, Vice Principal and College Office get the college; a Mentor gets mentees; a Class Incharge gets their class. Totals cover the newest 500 approved requests and say so when there are more.
- **Revoking** once any covered day has arrived requires a choice: **keep** the attendance already recorded, or **remove** it. The choice, the person and the time are recorded. Future days are always released.
- **HOD controls:** edit (dates and periods only while pending), send back for correction, add documents for the student. Each writes the change and its audit entry in one transaction.
- **Audit:** `colleges/{id}/permissionAudit`, create-only. The application has no update or delete path; anyone with Admin SDK or console access could still alter the data.
- **Approval levels:** Class Incharge, Mentor, Specific Faculty, HOD, Vice Principal, Principal; configurable per permission type. **The first approval closes the request.** Later levels are asked only when the earlier one times out (`/api/cron/permission-escalation`). A level with nobody to fill it is skipped.
- **Who configures:** the Principal, and an HOD only for a department the Principal has handed over.
- **Mentor:** the mentor recorded when the request was raised; a later mentor change does not move old requests.

## 4. UI library

No Material library was added. Material 3 shapes, tonal surfaces and state layers are built from the existing Tailwind tokens and primitives (`PermissionRegister.tsx`). A second component system (MUI or Material Web) would add bundle weight and a second theme to keep in step with the rest of the app. The new Permissions tab has this treatment; the older screens of the module keep their existing styling.

## 5. Migration (in this order)

1. `firebase deploy --only firestore:indexes`, then wait for the indexes to finish building. Until then the new lists answer "This list is not ready yet".
2. Deploy the application.
3. `npx tsx --env-file=.env scripts/backfill-permission-index-fields.mts` (dry run), then again with `--apply`. Until then, older requests do not appear in department, mentor or class views.

Only new fields are added. No existing field or history is rewritten.

## 6. Test report (21/12/2026)

| Run | Result |
|---|---|
| Unit and route tests for the module, approvals and route guards | 140 passed (56 emulator tests skipped in this run) |
| Emulator: overhaul, hierarchy, proof later, service, HOD year suites | 56 passed |
| `tsc --noEmit` | Clean apart from a stale generated file under `.next` |

- The older hierarchy, proof-later and service suites hard-code November 2026 dates. They were run with the clock faked to 09/11/2026 and fail on a later real date.
- The emulator does not check composite indexes, so the new index list is verified by reading only.
- No line-coverage figure: no coverage tool is installed.
- Not covered: UI component tests, a browser walkthrough, Playwright, and `npm run build`.

## 7. Demo walkthrough

1. **Student:** Permissions > New, pick dates and periods, attach proof, submit.
2. **HOD:** in the inbox, open the request, choose **Send Back** with a remark.
3. **Student:** **Correct and Resubmit**.
4. **HOD:** **Edit** or **Add Document**, then approve.
5. **HOD:** revoke it and choose whether to keep or remove recorded attendance.
6. **HOD:** Permissions tab > **My Students**: totals, per-student counts, search a student, open the profile card, expand a request, **View Full Details** for the approval trail and audit history.
7. **Faculty:** switch between **My Mentees**, **My Class** and **Involving Me** (view only).
8. **Principal:** Routing, set Mentor or Specific Faculty as a level for a permission type.
