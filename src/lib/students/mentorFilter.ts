// The student lists' "Mentor" filter (HOD, Principal / VP, College Office Students): one mentor (their login uid,
// as stored on the student - `mentorUid`), or NO_MENTOR for students with none. "" = no filter.
// The list response also carries the mentors of the students its OTHER filters match (`mentorOptions`), so the
// picker only offers mentors that can match - computed in memory from rows already read, no extra reads.

export const NO_MENTOR = "__none__";

type WithMentor = { mentorUid?: unknown; mentorName?: unknown };

export function matchesMentor(s: WithMentor, mentor: string | undefined): boolean {
  if (!mentor) return true;
  const uid = typeof s.mentorUid === "string" ? s.mentorUid : "";
  return mentor === NO_MENTOR ? !uid : uid === mentor;
}

export interface MentorOption { uid: string; name: string; count: number }

/** Mentors of these students (most mentees first, then name), and how many have none. */
export function mentorOptionsOf(rows: WithMentor[]): { mentors: MentorOption[]; noMentor: number } {
  const by = new Map<string, MentorOption>();
  let noMentor = 0;
  for (const s of rows) {
    const uid = typeof s.mentorUid === "string" ? s.mentorUid : "";
    if (!uid) { noMentor += 1; continue; }
    const cur = by.get(uid) ?? { uid, name: String(s.mentorName ?? "").trim() || "Counsellor", count: 0 };
    cur.count += 1;
    by.set(uid, cur);
  }
  return { mentors: [...by.values()].sort((a, b) => a.name.localeCompare(b.name)), noMentor };
}

/** The `mentor` request parameter, cleaned ("" = no filter). */
export function parseMentorParam(raw: string | null): string {
  const v = (raw ?? "").trim();
  return v === NO_MENTOR || /^[A-Za-z0-9_-]{1,128}$/.test(v) ? v : "";
}
