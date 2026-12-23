---
paths:
  - "src/lib/budget/**"
  - "src/app/api/college/budget-requests/**"
  - "src/app/(dashboard)/hod/budget/**"
  - "src/app/(dashboard)/panel/budget/**"
  - "src/components/shared/budget/BudgetInchargeCard.tsx"
---

# Budget In-charge (HOD names a faculty member to enter the department budget)

- **What:** after the Principal / VP releases a Budget Cycle, each HOD gets a `budgetRequests` doc (`PENDING_SUBMISSION`). The HOD may name ONE faculty member of the department as **budget in-charge for that request** (`budgetInchargeUid` / `budgetInchargeName`, set by `PATCH budget-requests/[id]` `{ action: "ASSIGN_INCHARGE", inchargeUid | null }`). The HOD keeps full control: add, edit, remove, and **only the HOD submits** to the Principal. The in-charge enters / edits / removes items and **saves a draft** (`{ action: "SAVE_DRAFT" }`) - status and history never change on a save.
- **When it is editable:** only while the budget is being prepared (`PENDING_SUBMISSION` or `RETURNED_TO_HOD`), never an emergency request (`lib/budget/incharge.ts` is the one rule set). After the HOD submits, the in-charge is read-only; a return to the HOD lets them edit again. Naming, changing or clearing is the same window. The save re-reads inside a transaction, so a save that races the HOD's submit can never overwrite it (409).
- **Who may be named:** active `PANEL_MEMBER` of the request's department, not the HOD, not RESIGNED / RETIRED (`exitedFacultyUidsOrNone`); list from `GET budget-requests/[id]/incharge-candidates` (HOD only).
- **Faculty side:** `Department Budget` (`/panel/budget`, `/panel/budget/[id]`), shown only when `my-assignments` returns `budgetIncharge: true` (`useNavVisibility`). `GET budget-requests` and `GET [id]` accept `PANEL_MEMBER` but return / allow only requests whose `budgetInchargeUid` is the caller (the list is filtered in the query; the single GET answers 403 otherwise). Any other PATCH by a faculty login is 403.
- **Staff Salaries stay with the HOD:** they are priced from pay structures and headcounts (sensitive), so the in-charge form hides that category and `saveDraft` keeps whatever Staff Salaries lines are stored, ignoring any the client sends. The salary-structure and faculty-list APIs were deliberately NOT opened to faculty.
- **Trail:** `lastDraftByUid/Name/At` is shown to the HOD ("Items last saved by ..."); audit `BUDGET_INCHARGE_ASSIGNED` / `BUDGET_INCHARGE_CLEARED` / `BUDGET_DRAFT_SAVED`; the in-charge gets a workflow notification (`BUDGET_INCHARGE_ASSIGNED`, link `/panel/budget`), a replaced in-charge a plain one. The HOD's submit clears every "your turn" popup on the request (existing behaviour).
- **Not changed:** the Principal verify / Finance approve stages, emergency requests, `verifySession.ts`, `scope.ts`. Tests: `lib/budget/incharge.test.ts`.
