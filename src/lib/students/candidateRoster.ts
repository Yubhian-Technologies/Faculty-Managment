// The Students list (Office / Principal) first picks a CANDIDATE roster from Firestore - everyone matching the ONE filter
// that can be pushed down (department, else year, else course, else status, else section, else the whole college) - and
// then narrows it in memory (search, mentor, entry, roll range, the other structural filters). Only the first step costs
// reads, and it depends on that one filter alone, so the shared copy is keyed by it: typing another search term, picking a
// mentor or a roll range reuses the same candidates instead of reading the roster again.
//
// Pure helpers here (key, compact JSON form); the reads and the cache call are in paginatedList.ts.

/** The one filter pushed down to Firestore. */
export type CandidateScope =
  | { kind: "departments"; names: string[] }
  | { kind: "year"; year: number }
  | { kind: "course"; course: string }
  | { kind: "status"; status: string }
  | { kind: "section"; section: string }
  | { kind: "all" };

/**
 * Unambiguous cache key: a JSON array, so a value containing "|" or "," can never read as another scope. College id first (no
 * entry is ever shared between colleges). Department names are de-duplicated and sorted: the roster they match does not
 * depend on their order.
 */
export function candidateRosterKey(collegeId: string, scope: CandidateScope): string {
  const value =
    scope.kind === "departments" ? [...new Set(scope.names)].sort()
      : scope.kind === "year" ? scope.year
        : scope.kind === "course" ? scope.course
          : scope.kind === "status" ? scope.status
            : scope.kind === "section" ? scope.section
              : null;
  return JSON.stringify(["studentCandidates", collegeId, scope.kind, value]);
}

/** The student fields the in-memory filters, the order and the Mentor picker read. */
export interface CandidateFields {
  name?: unknown; rollNumber?: unknown; email?: unknown; year?: unknown; section?: unknown;
  secondaryDepartment?: unknown; course?: unknown; status?: unknown; studentType?: unknown; admissionType?: unknown;
  mentorUid?: unknown; mentorName?: unknown;
}

// Columns whose values repeat for most students (a handful of departments, courses, statuses, mentors): stored once in a
// table and referred to by position, which keeps about 5,000 students near 0.5 MB (the shared cache refuses items over 2 MB).
const TABLE_COLUMNS = ["secondaryDepartment", "course", "status", "studentType", "admissionType", "mentorUid", "mentorName"] as const;
const PLAIN_COLUMNS = ["name", "rollNumber", "email", "year", "section"] as const;

/** Compact, plain-JSON copy of a roster, in the order given. */
export interface EncodedRoster { ids: string[]; table: string[]; rows: unknown[][] }

const present = (v: unknown) => v !== undefined && v !== null;

export function encodeRoster(docs: { id: string; data: CandidateFields }[]): EncodedRoster {
  const table: string[] = [];
  const at = new Map<string, number>();
  const ref = (v: unknown): unknown => {
    if (!present(v)) return -1;
    // Anything that is not text is kept as it is, wrapped so it can never be mistaken for a table position.
    if (typeof v !== "string") return [v];
    let i = at.get(v);
    if (i === undefined) { i = table.length; table.push(v); at.set(v, i); }
    return i;
  };
  return {
    ids: docs.map((d) => d.id),
    table,
    rows: docs.map(({ data }) => [
      ...PLAIN_COLUMNS.map((c) => (present(data[c]) ? data[c] : null)),
      ...TABLE_COLUMNS.map((c) => ref(data[c])),
    ]),
  };
}

/** The fields back as the documents had them (a field a student lacked stays absent). */
export function decodeRoster(e: EncodedRoster): { id: string; data: CandidateFields }[] {
  const unref = (v: unknown): unknown => (v === -1 ? undefined : Array.isArray(v) ? v[0] : e.table[v as number]);
  return e.ids.map((id, i) => {
    const row = e.rows[i];
    const data: Record<string, unknown> = {};
    PLAIN_COLUMNS.forEach((c, j) => { if (row[j] !== null) data[c] = row[j]; });
    TABLE_COLUMNS.forEach((c, j) => { const v = unref(row[PLAIN_COLUMNS.length + j]); if (v !== undefined) data[c] = v; });
    return { id, data };
  });
}

/** Past this many students the copy would approach the shared cache's 2 MB item limit: read live instead of storing it. */
export const MAX_CACHED_CANDIDATES = 12_000;
