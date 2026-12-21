---
paths:
  - "src/lib/dashboard/dashboardReads*"
  - "src/lib/dashboard/hodDashboardServer*"
  - "src/lib/firebase/readCounter*"
  - "src/lib/notifications/liveFeed*"
---

# Firestore read cost (Dec 2026: reads rose from ~3M to ~17M a day)

- **Measure first:** set `FIRESTORE_READ_LOG=1` in Vercel and redeploy; every server instance then logs `[firestore-reads] {windowSec, total, routes:[[route,{calls,reads}]...]}` about once a minute (`lib/firebase/readCounter.ts`, installed from `getAdminDb`; counts documents per API route via the `x-fms-path` header the proxy stamps; off = no cost). Sum the lines over a school day in the Vercel logs. Reads sit near zero overnight and peak 1-2.5M an hour 9:00-18:00 IST (also a jump at 17:00): it is users, not a job. Cloud Monitoring metric `firestore.googleapis.com/document/read_count` gives the hourly total (the console does not split by collection). **By collection:** each line also carries `byCollection` (top 40 collections, all routes) and `routeCollections` (the 30 busiest routes, their top 8 collections) - collection ids only, never a document id or value; `python3 work/analyze-firestore-collections.py EXPORT.txt --collection timetableSlots` lists which routes read a collection and how much.
- **Dashboards (`hod|principal` `part=today`, `lib/dashboard/hodDashboardServer.ts`):** an HOD now reads only their sections' sessions of the day and only their departments' approved leave (`lib/dashboard/dashboardReads.ts`; the college-wide view reads leave that has not ended, index `leaveRequests (status, toDate)`); either narrower query falls back to the old wide read if the database refuses it. The three dashboards refresh every 10 minutes (was 5).
- **Not done yet:** the attendance tally (`studentAttendanceTally`) was never backfilled (0 docs, `readyFrom` 2020-01-01), so every student / HOD / Principal attendance view re-reads the semester's sessions live - the next big saving; notifications are paused (`lib/notifications/liveFeed.ts`).
