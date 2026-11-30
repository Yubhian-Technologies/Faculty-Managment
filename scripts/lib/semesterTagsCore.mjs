// Pure rules for scripts/backfill-semester-tags.mjs (tested in src/lib/college/semesterTags.test.ts).
//
// An untagged teaching assignment / timetable slot (written before its course-year had semester dates) counts as
// current in every semester, so it never resets. The backfill gives it the course-year's WORKING semester on the
// day it runs (the semester running, else the next to start - the same rule as lib/college/semester.ts
// resolveCurrentSemester): nothing changes today (it was current and still is), and at that semester's end it
// becomes history like everything else. No working semester (none set, or all ended) = left untagged.

const IST_MS = 330 * 60 * 1000;

/** IST calendar day of a stored date (Firestore Timestamp, Date or "YYYY-MM-DD"). */
export function istDay(v) {
  if (typeof v === "string") return /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : "";
  const d = v && typeof v.toDate === "function" ? v.toDate() : v instanceof Date ? v : null;
  return d && !Number.isNaN(d.getTime()) ? new Date(d.getTime() + IST_MS).toISOString().slice(0, 10) : "";
}

/** The working semester number on `day`, from a timing's `semesters`; null when there is none. */
export function workingSemesterOn(semesters, day) {
  const list = (semesters ?? [])
    .map((s) => ({ semester: s.semester, start: istDay(s.startDate), end: istDay(s.endDate) }))
    .filter((s) => s.start && s.end);
  const running = list.find((s) => s.start <= day && day <= s.end);
  if (running) return running.semester;
  const next = list.filter((s) => s.start > day).sort((a, b) => a.start.localeCompare(b.start))[0];
  return next ? next.semester : null;
}

/**
 * What to tag. items: [{ id, kind: "assignment" | "slot", data }], timingById: Map("<courseId>_year<n>" -> timing).
 * Returns { tag: [{ id, kind, field, semester }], skipped: [{ id, kind, reason }] }.
 */
export function planSemesterTags(items, timingById, day) {
  const tag = [];
  const skipped = [];
  for (const { id, kind, data } of items) {
    const field = kind === "assignment" ? "timetableSemester" : "semester";
    if (data[field] != null) continue; // already tagged
    if (kind === "assignment" && data.isPast) continue; // a recorded past assignment: history already
    if (!data.courseId || data.year == null) { skipped.push({ id, kind, reason: "no course / year" }); continue; }
    const timing = timingById.get(`${data.courseId}_year${data.year}`);
    if (!timing) { skipped.push({ id, kind, reason: "no own timing (shared year) - stays as before" }); continue; }
    if (!(timing.semesters ?? []).length) continue; // no semester dates: no semester concept, nothing to do
    const semester = workingSemesterOn(timing.semesters, day);
    if (semester == null) { skipped.push({ id, kind, reason: "no running or next semester set" }); continue; }
    tag.push({ id, kind, field, semester });
  }
  return { tag, skipped };
}
