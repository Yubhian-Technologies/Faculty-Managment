// Pure rules for scripts/remove-after-classwork-end.mjs (tested in src/lib/college/afterClassWork.test.ts).
//
// What "recorded after the class-work end" means for one course-year's semester:
//   a student-attendance session or class adjustment whose DATE is after the cut-off (the semester's last class
//   day) and before the next semester's first class day - a day that is no class day of any semester.
// Sessions are only taken from the course-year's own sections, and a session stamped with ANOTHER semester is
// never taken. Everything dated on or before the cut-off is left alone.

const inWindow = (date, cutoff, nextStart) => typeof date === "string" && date > cutoff && (!nextStart || date < nextStart);

/** The lock doc id that keeps one period in at most one open adjustment (lib/classAdjustments/rules.ts slotLockId). */
export const lockIdOf = (date, leg) => `${date}__${leg.sectionId}__${leg.day}__P${leg.periodNumber}__${leg.fromFacultyId}`;

/**
 * input: { cutoff, nextStart, semester, sectionIds: Set<string>,
 *          sessions: [{ id, data }], adjustments: [{ id, data }] }
 * returns { sessions: [{ id, data }], adjustments: [{ id, data }], lockIds: string[] }
 */
export function planAfterClassWork({ cutoff, nextStart, semester, sectionIds, sessions, adjustments }) {
  const takenSessions = sessions.filter(({ data }) =>
    sectionIds.has(data.sectionId) && inWindow(data.date, cutoff, nextStart) && (data.semester == null || data.semester === semester));
  const takenAdjustments = adjustments.filter(({ data }) =>
    inWindow(data.date, cutoff, nextStart) && (data.legs ?? []).length > 0 && data.legs.every((l) => sectionIds.has(l.sectionId)));
  const lockIds = takenAdjustments.flatMap(({ data }) => data.legs.map((l) => lockIdOf(data.date, l)));
  return { sessions: takenSessions, adjustments: takenAdjustments, lockIds };
}

/** Each semester's Class-Work End / next Class-Work Start from a timing's stored list (dates as "YYYY-MM-DD"). */
export function semesterWindow(list, semester) {
  const own = list.find((s) => s.semester === semester);
  if (!own) return null;
  const next = [...list].filter((s) => s.semester > semester).sort((a, b) => a.semester - b.semester)[0];
  return { classWorkEnd: own.classWorkEnd || own.end, nextStart: next ? next.classWorkStart || next.start : null };
}
