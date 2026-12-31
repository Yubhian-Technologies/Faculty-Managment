---
paths:
  - "src/lib/leave/periodCoverage*"
  - "src/lib/leave/substitutionPool*"
---

# Shared substitution pool (live leaves, one read per fleet)

- `getActiveSubstitutionsForDates` (lib/leave/periodCoverage.ts) builds ONE pool per college of the substitutions in force (APPROVED leaves, or pending ones whose substitute ACCEPTED the period, plus ACTIVE manager adjustments): it reads every live leave (about 280) and every active adjustment. Every server instance built its own copy every 2 minutes - `leaveRequests` was 62% of `student/me/today`'s reads in the 15-16/12/2026 logs. `lib/leave/substitutionPool.ts` now shares it: key `substitutionPool|{college}`, 2 minutes, tag `substitutionPool:{college}`.
- **Stored:** per entry the covered person's uid and name and the plain period substitution - never the leave request. The entry carries the time it was built (`at`) and is refused at 2 minutes of age, and an instance's own copy expires with THAT time, so the two windows never add up (the older per-request result copy, 2 minutes from when it was computed, is unchanged). Validated element by element; anything unusable, a cache failure, timeout or open breaker means the pool is read from Firestore as before. A pool that starts later than the earliest date asked for is not used.
- **Writers:** `invalidateSubstitutionCache(college)` (called by `adjustment-response`) now also expires the entry for every instance. Leave decisions and adjustment writes do not call it (as before): they show within the 2 minutes. `fresh: true` (the attendance write gate, class adjustments) reads Firestore and neither reads nor writes the pool.
- **Latency:** the student routes call `prewarmSubstitutions` first so the pool's lookup runs beside their section lookups: a hung cache costs one 250 ms wait, not two in a row (the breaker is per namespace: `substitutionPool` is its own).
- Measured (FakeFirestore, 280 live leaves): a new server instance's `today` read 329 documents before, 48 now. Tests `substitutionPool.test.ts`, `readCost.test.ts`.
- **The covered sections' periods** (`loadActiveSubstitutions`): display callers take them from the stored section week (`loadManySectionSlots`, `lib/students/sectionWeekStore.ts`), not from `timetableSlots`: about 2 reads per section instead of one per period (it was the largest timetable read in `late-mark` / `teaching-assignments`, 30/12/2026 log). `fresh: true` (write gates) still reads the slots. Test `substitutionSlots.readCost.test.ts`.
