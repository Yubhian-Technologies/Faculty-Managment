---
paths:
  - "src/lib/timetable/facultySlots*"
---

# Faculty slot list (`facultySlots`): one person's timetable, shared

- `lib/timetable/facultySlots.ts` `loadFacultySlots(db, college, facultyId, { fresh })`: every `timetableSlots` doc of one faculty member (all days, all semesters), key `facultySlots|{college}|{facultyId}`, 60 s, tag `facultySlots:{college}`, through `sharedPeek` / `storeInBackground` like `sectionCore` (a miss, error, timeout, open breaker, malformed entry or another person's entry reads Firestore as before; one live load per instance at a time; Timestamps revived; ids with `|` and an empty faculty id are never cached). Used by GET `teaching-assignments` (faculty view: it read the person's slots TWICE per call - once itself, once in `facultyElectiveSlots` - now one shared list) - it was 31% of `timetableSlots` reads (15-16/12/2026 log). `?fresh=1` reads live and neither reads nor writes the cache.
- **Writers expire it** (`expireFacultySlots(college)`: this instance's memory + the shared tag): `publishSectionDraft`, `createAssignmentWithSlots`, `deleteAssignmentWithSlots`, `replaceAssignmentFaculty`, `pinSlotWithChecks` (also counselling sync), `timetable-slots` DELETE / POST rollback, `timetable/reset`. NOT expiring (show within the 60 s TTL plus the instance's 10 s memo, about 70 s): the CRT overlay sync, `faculty-assignment-requests`, hours cascade, the semester sweep, any script. Tests `facultySlots.test.ts`.
