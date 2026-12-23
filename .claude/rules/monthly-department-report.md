---
paths:
  - "src/app/*/hod/monthly-report/**"
  - "src/app/*/principal/monthly-report/**"
  - "src/app/api/college/monthly-reports/auto/**"
  - "src/lib/monthlyReport/**"
---

# Monthly Department Report: automatic points

- HOD > Monthly Report (`/hod/monthly-report`), Principal / VP (`/principal/monthly-report`): `colleges/{c}/monthlyReports/{YYYY-MM}__{departmentId}`, sections `settings/monthlyReportSections` (`lib/monthlyReport`).
- **Automatic points are read, never written by other modules** (`auto.ts` pure, `autoServer.ts` loads; `GET api/college/monthly-reports/auto?month&departmentId`): published Mid timetables and results, approved publications (by approval month), approved event requests, approved student permissions, approved R&D conferences / workshops / hackathons, faculty profile trainings and awards (no approval - the HOD's review is the check). Submit freezes them into `autoEntries` (hidden ones, each with a reason, left out); `entries` holds only typed points. Plan and next phases: `docs/designs/monthly-report-automation.md`.
