// The tally's counting rule over a student's class sessions, for `attendance-tally.mjs check`: a student on the roster has
// held the class, and attended it when marked Present or On Duty (an approved permission) - the same as
// src/lib/studentAttendance/counting.ts, which a test holds this to.

/** subjectId -> { h: held, a: attended } for one student. `sessions` are SUBMITTED sessions ({ subjectId, entries }). */
export function countSessions(sessions, studentId) {
  const out = new Map();
  for (const s of sessions) {
    const e = (s.entries ?? []).find((x) => x.studentId === studentId);
    if (!e) continue;
    const t = out.get(s.subjectId) ?? { h: 0, a: 0 };
    t.h += 1;
    if (e.status === "PRESENT" || e.status === "ON_DUTY") t.a += 1;
    out.set(s.subjectId, t);
  }
  return out;
}
