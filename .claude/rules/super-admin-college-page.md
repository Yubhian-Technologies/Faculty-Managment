---
paths:
  - "src/components/colleges/**"
  - "src/lib/colleges/**"
  - "src/app/(dashboard)/super-admin/colleges/**"
  - "src/app/(dashboard)/super-admin/settings/**"
  - "src/app/api/admin/colleges/**"
---

# Super Admin college page (one place per college)

- **Where:** Super Admin > Colleges > <college> (`/super-admin/colleges/[id]`, `components/colleges/CollegeHub.tsx`; the tab is `?tab=overview|features|payments|messaging|academic|menus`, the payments account `&account=fees|exam`). Overview (details, Setup Checklist, state of both payment accounts), Features, Payments (the college fees account and the separate exam fee account, same form with API keys for the static IPs, each with its payments list), Messaging (WhatsApp templates, HOD WhatsApp, Visitor Pass WhatsApp), Academic Rules (Faculty Norms), Menus & Dashboards (Navigation Visibility; Customise Dashboards is still its own page with its own picker). The college is fixed by the page, so those cards take `collegeId` and have no picker. Super Admin > Settings keeps only group-wide items (Change Password, a pointer to Colleges, Leave Policy link).
- **Compare:** Colleges list > Compare (`CollegeCompare`): features x colleges plus how much of each college's setup is done. Data: `GET /api/admin/colleges/features` (`lib/colleges/featureState.ts`, read only, never a Working Key). `PUT` {collegeId, counsellingPeriods?, facultySingleSource?} switches the two settings (audit `COUNSELLING_PERIODS_SWITCHED` / `FACULTY_SINGLE_SOURCE_SWITCHED`); the COUNSELLING_PERIOD_COLLEGES / FACULTY_SINGLE_SOURCE_COLLEGES environment values still win ("Set on the server; can't be turned off here").
- **Adding a feature or setup step:** add its cell in `featureState.ts` (and `FEATURE_LABELS` in `CollegeCompare.tsx`), and a card to the right tab. Never add a college picker to a card that lives on the college page.
