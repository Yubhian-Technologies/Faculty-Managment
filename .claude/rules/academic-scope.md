---
paths:
  - "src/lib/college/taughtYears*"
  - "src/lib/departments/yearDependents*"
---

# Academic scope: Years Taught, shared years, course length

- **Empty Years Taught = NOT CONFIGURED, never "all years".** `resolveTaughtYears` / `admitYear` (`src/lib/college/taughtYears.ts`) are the one answer; section create/edit/reassign, unassigned student create, exam configuration and subject assignment refuse a year the department doesn't teach (a department with none gets a "no Years Taught set" 400). Pickers show no years rather than every year. Never write `years.length > 0 && !years.includes(y)` or `years.length ? filter : all`.
- **Editing Years Taught is guarded** (`checkYearsEdit`, `src/lib/departments/yearDependents.ts`, called from `college/departments` PATCH for per-course set/clear and the flat field): refused 409 if sections / students (not graduated) / teaching assignments / timetable slots / subject assignments / timings / exam configurations are still filed under a (course, year) the edit would take away, 400 if it would leave a department with no years. A year still covered by a shared-year manager is not "lost". Nothing is written on a refusal.
- **Course Catalog is the source of the Course docs' name / code / length** (`catalogSync.ts`, `course-catalog/[id]` PATCH): saving name/code/duration syncs every department's Course doc in the same atomic batch (and repairs drift), refuses to shorten a course while years past the new length are taught or hold data, and a rename refreshes the live copies (`students.course`, `sections.courseName`, `teachingAssignments.courseName`). Display snapshots (exam circulars, mid schedules, candidate applications) are not rewritten.
- **Department rename never touches another department's rows** (`renameCascade.ts`): the by-id pass skips a doc whose stored name is another department's current name (teaching assignments store the SECTION's department name beside the COURSE owner's id), and an existing id is never overwritten - only a missing one is stamped.
- **No assumed course shape.** Year lists come from `Course.durationYears` (`courseYearNumbers`, `selectableYears`); semesters from the course's own `courseYearTimings` (`semesterPlan`, `useCourseSemesterPlan`) with a single labelled fallback of 2/year only when a course has none.
