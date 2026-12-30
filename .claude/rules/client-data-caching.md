---
paths:
  - "src/lib/client/cachedFetch.ts"
  - "src/lib/students/paginatedList.ts"
  - "src/lib/students/sectionCounts.ts"
  - "src/hooks/useApiQuery.ts"
  - "src/lib/records/**"
---

# Data reuse (browser and server lists)

## Browser: `cachedFetch` (lib/client/cachedFetch.ts)

- For GETs a screen repeats on every visit (lists, dropdowns). Returns a normal `Response`. 2 min; `REFERENCE_REUSE_MS` (5 min) for courses / academic years.
- Any other request to `/api/` from the tab empties it (before and after), so a writer never has to remember anything. A save from another tab or person can take up to the reuse time to show.
- A Load button must call `clearCachedFetches()`. Screens that must always be live (timetable, teaching assignments, attendance) use plain `fetch`.
- Used by: Students (College Office, Principal, HOD), Faculty (HOD, Principal, College Office), HOD Sections, the students overview.

## Browser: `useApiQuery` (hooks/useApiQuery.ts)

- A screen's shared GET through React Query (`isPending`, `refetch`, `setData` for an optimistic change). Same URL = one request and one cache entry across screens.
- A save from the tab expires every entry (in `cachedFetch.ts`; sign-in, push and notification writes do not). On screen it is read again, so no manual reload is needed after a write.
- Used by: faculty (HOD, College Office), supporting staff (HOD, Principal, College Office).

## Server: after a record write (lib/records/postWrite.ts)

- Student writers note what changed on `StudentPostWrite` (`listsChanged`, `gatePasses`, `leftCollege`) and `run()` it in a `finally`. Faculty writers call `afterFacultyWrite` after the commit. Do not call the cache / gate pass / membership helpers from a route.

## Server

- `GET sections?light=1`: no `studentCount`. Only for files that never read it (guard: `sections/light.route.test.ts`).
- `GET students?labBatches=1` / `?departmentCounts=1`: the same HOD scope as the list, only labels / [department, core department] counts.
- Office / Principal list candidates: 5 min on Vercel, 30 s elsewhere (no tag expiry off Vercel). Graduated view: compact index, 10 min, Vercel only.
- Both are tagged `students:{collegeId}`. A new student writer must call `invalidateSectionCountCache` / `invalidateSectionRosterCache`, or be listed in `lib/students/studentWriters.inventory.test.ts` as changing no list field.
