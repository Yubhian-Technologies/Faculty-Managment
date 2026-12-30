import { sharedCached } from "@/lib/cache/sharedCache";
import { whereIn } from "@/lib/firestore/inQuery";
import { candidateRosterKey, decodeRoster, encodeRoster, MAX_CACHED_CANDIDATES, type CandidateScope, type EncodedRoster } from "@/lib/students/candidateRoster";
import type { StudentListItem, StudentRecord } from "@/types";
import { matchesMentor, mentorOptionsOf } from "@/lib/students/mentorFilter";
import { studentEntryType } from "@/lib/students/principalView";
import { compareStudentsBySectionThenRoll } from "@/lib/students/listOrder";
import { sectionMatchesFilter, UNASSIGNED_SECTION } from "@/lib/students/sectionFilter";
import { compareGraduates, graduateBatchLabel, graduateCourseLabel, graduateFacets } from "@/lib/students/graduates";

// Server-side pagination for the College Office / Principal-tier Students
// list (the roles that see the whole college unscoped - no HOD/PANEL_MEMBER
// fan-out to reconcile with LIMIT/OFFSET, see college/students/route.ts GET).
//
// Firestore can't do arbitrary substring search across several fields, and an
// OR across department/secondaryDepartment (the existing "shared-first-year
// student stays visible under either name" rule - see StudentRecord.
// secondaryDepartment's own doc-comment) can't be expressed as one query
// either. So exactly ONE structural filter (department, else year, else
// course - department preferred as usually the most selective) is pushed
// down to Firestore as a BARE equality `.where()` - deliberately with no
// `.orderBy()` alongside it, so every branch here is servable by the
// automatic single-field index Firestore already maintains for every field,
// and never needs a composite index to be deployed first (combining an
// equality filter with an orderBy on a *different* field is exactly what
// forces one - the mistake an earlier version of this file made, which
// surfaced as a 500 the moment a course/department/year filter was used).
// Everything else - the other structural filters, the free-text search
// Firestore can't do natively, and the display order itself (Year, Section, then
// Regd. No - see compareStudentsBySectionThenRoll) - is applied in-route, in
// memory, over that already-narrowed candidate set. With NO filter at all the
// candidate set is the whole roster: the order can't be a Firestore orderBy
// (mixed-case Regd. Nos, "natural" 2-before-10 order, blank sections last), so
// that request reads everything and pages it in memory too.
//
// The response sent to the browser is always exactly one page, regardless of
// which path was taken - the client never downloads the full roster.

export interface StudentListQuery {
  page: number;
  pageSize: number;
  /** Trimmed, lower-cased. "" means no search. */
  search: string;
  /**
   * Exact department name(s); matches department OR secondaryDepartment.
   * [] means no filter. More than one name is how a "no own sections"
   * shared-first-year parent's filter rolls up to include its children too
   * (see expandDepartmentNameForRollup, academicStructure.ts) - the caller
   * expands a single picked name into this array before calling in, this
   * file stays agnostic to why there's more than one.
   */
  departments: string[];
  /**
   * Exact "core department" name - a student's `secondaryDepartment`, the real
   * branch a shared-first-year student belongs to while the feeder department
   * holds them. "" means no filter. Only ever meaningful alongside
   * `departments`: it narrows a feeder department's roll-up to one of the
   * branches it manages. Applied in memory, like the other non-structural
   * filters, over the candidate set `departments` already narrowed.
   */
  coreDepartment?: string;
  /** Exact course name. "" means no filter. */
  course: string;
  /** null means no filter. */
  year: number | null;
  /**
   * The years the picked department is actually configured to teach - what
   * "All years" means once a department is chosen, rather than "no filter at
   * all". A department filter matches department OR secondaryDepartment, so
   * picking a branch that teaches years 2-4 otherwise also returned the 1st
   * years a feeder department holds for it. [] / absent means no filter, which
   * is still what "All years" means with no department picked.
   */
  years?: number[];
  /** Exact studentType ("Regular"/"Lateral"). "" means no filter. */
  studentType: string;
  /** "regular" / "lateral", read however it was recorded (studentEntryType) - the Principal page's filter. */
  entry?: "regular" | "lateral";
  /** Exact status (e.g. "DETAINED"). ""/absent means no filter. */
  status?: string;
  /**
   * Inclusive roll-number range, compared upper-cased as strings (the same rule
   * as the HOD page's range - hodPagedList.fetchHodStudentsMatching). Either end
   * may be left blank for an open-ended range; both given in the wrong order are
   * swapped. A student with no Regd. No never matches an active range.
   * Applied in memory over the candidate set like the other non-structural
   * filters: Regd. Nos are stored in mixed case ("24pa1a1222" next to
   * "24PA1A1241"), so a Firestore range query on `rollNumber` would miss rows.
   */
  rollFrom?: string;
  rollTo?: string;
  /**
   * Section name ("A"), or UNASSIGNED_SECTION for students placed in none -
   * see lib/students/sectionFilter.ts. "" / absent means no filter. Narrows
   * whatever the other filters picked; a name is pushed down to Firestore only
   * when no other structural filter is active (below).
   */
  section?: string;
  /** A mentor's login uid, or NO_MENTOR (lib/students/mentorFilter.ts). "" / absent means no filter. */
  mentor?: string;
}

type Doc = FirebaseFirestore.QueryDocumentSnapshot;

// How long the matching ids of the Office / Principal list are reused. Every route that changes a filter or sort field
// expires them (tag `students:{college}`, see studentWriters.inventory.test.ts). Off Vercel there is no tag expiry, so
// the short time is kept there: a longer one would show a stale list after your own save.
const candidateTtlMs = () => (process.env.VERCEL === "1" ? 5 * 60_000 : 30_000);
const GRADUATE_INDEX_TTL_MS = 10 * 60_000;

type RollRange = Pick<StudentListQuery, "rollFrom" | "rollTo">;

/** Whether `roll` lies inside the (possibly open-ended) inclusive range. */
export function rollInRange(roll: unknown, range: RollRange): boolean {
  let lo = (range.rollFrom ?? "").trim().toUpperCase();
  let hi = (range.rollTo ?? "").trim().toUpperCase();
  if (!lo && !hi) return true;
  const value = typeof roll === "string" ? roll.trim().toUpperCase() : "";
  if (!value) return false;
  if (lo && hi && lo > hi) [lo, hi] = [hi, lo];
  if (lo && value < lo) return false;
  if (hi && value > hi) return false;
  return true;
}

function matchesRemaining(
  data: FirebaseFirestore.DocumentData,
  opts: Pick<StudentListQuery, "entry" | "search" | "course" | "year" | "years" | "studentType" | "status" | "rollFrom" | "rollTo" | "coreDepartment" | "section" | "mentor">
): boolean {
  if (!matchesMentor(data, opts.mentor)) return false;
  if (opts.status && data.status !== opts.status) return false;
  if (opts.year !== null && Number(data.year) !== opts.year) return false;
  if (opts.section && !sectionMatchesFilter(data.section, opts.section)) return false;
  if (opts.years && opts.years.length > 0 && !opts.years.includes(Number(data.year))) return false;
  if (opts.coreDepartment && data.secondaryDepartment !== opts.coreDepartment) return false;
  if (opts.course && data.course !== opts.course) return false;
  if (opts.studentType && data.studentType !== opts.studentType) return false;
  if (opts.entry && studentEntryType(data).toLowerCase() !== opts.entry) return false;
  if (!rollInRange(data.rollNumber, opts)) return false;
  if (opts.search) {
    const name = String(data.name ?? "").toLowerCase();
    const roll = String(data.rollNumber ?? "").toLowerCase();
    const email = String(data.email ?? "").toLowerCase();
    if (!name.includes(opts.search) && !roll.includes(opts.search) && !email.includes(opts.search)) return false;
  }
  return true;
}

/** Dedupes by id (a shared-first-year student's department/secondaryDepartment
 *  queries can both match the same doc) and sorts in the standard student list
 *  order - Regd. No, with roll-less students after them by name (see
 *  lib/students/listOrder.ts). */
function dedupeAndSortByName(docs: Doc[]): Doc[] {
  const seen = new Set<string>();
  const out: Doc[] = [];
  for (const d of docs) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    out.push(d);
  }
  return out.sort((a, b) => {
    const da = a.data() as { rollNumber?: string; name?: string; section?: string; year?: number };
    const db = b.data() as { rollNumber?: string; name?: string; section?: string; year?: number };
    return compareStudentsBySectionThenRoll(
      { id: a.id, year: da.year, section: da.section, rollNumber: da.rollNumber, name: da.name },
      { id: b.id, year: db.year, section: db.section, rollNumber: db.rollNumber, name: db.name }
    );
  });
}

/** The ONE filter pushed down to Firestore, in the order of preference (everything else is applied in memory). */
export function candidateScope(params: Pick<StudentListQuery, "departments" | "year" | "course" | "status" | "section">): CandidateScope {
  // Every name: a rollup over more than 30 is read in chunks (lib/firestore/inQuery.ts), never cut.
  if (params.departments.length > 0) return { kind: "departments", names: params.departments };
  if (params.year !== null) return { kind: "year", year: params.year };
  if (params.course) return { kind: "course", course: params.course };
  if (params.status) return { kind: "status", status: params.status };
  // A section name alone (no department / year / course / status) is a bare equality too. "Unassigned" can't be: a
  // student saved without the field has no value to match, so that one falls through to the full read below and is
  // judged in memory by matchesRemaining.
  if (params.section && params.section !== UNASSIGNED_SECTION) return { kind: "section", section: params.section };
  // Search-only, no structural filter - the one case Firestore genuinely can't narrow server-side.
  return { kind: "all" };
}

async function readCandidates(studentsColl: FirebaseFirestore.CollectionReference, scope: CandidateScope): Promise<Doc[]> {
  if (scope.kind === "departments") {
    // "in" only when there's more than one name to match (the rollup case) - a bare "==" for the common single-name case
    // needs no composite index, same reasoning as every other branch in this file (see top-of-file comment).
    const names = scope.names;
    const byDeptQuery = names.length > 1
      ? whereIn(studentsColl, "department", names)
      : studentsColl.where("department", "==", names[0]);
    const bySecondaryQuery = names.length > 1
      ? whereIn(studentsColl, "secondaryDepartment", names)
      : studentsColl.where("secondaryDepartment", "==", names[0]);
    const [byDept, bySecondary] = await Promise.all([byDeptQuery.get(), bySecondaryQuery.get()]);
    return dedupeAndSortByName([...byDept.docs, ...bySecondary.docs]);
  }
  if (scope.kind === "year") return dedupeAndSortByName((await studentsColl.where("year", "==", scope.year).get()).docs);
  if (scope.kind === "course") return dedupeAndSortByName((await studentsColl.where("course", "==", scope.course).get()).docs);
  if (scope.kind === "status") return dedupeAndSortByName((await studentsColl.where("status", "==", scope.status).get()).docs);
  if (scope.kind === "section") return dedupeAndSortByName((await studentsColl.where("section", "==", scope.section).get()).docs);
  return dedupeAndSortByName((await studentsColl.get()).docs);
}

async function resolveCandidates(
  studentsColl: FirebaseFirestore.CollectionReference,
  params: Pick<StudentListQuery, "departments" | "year" | "course" | "status" | "section">
): Promise<Doc[]> {
  return readCandidates(studentsColl, candidateScope(params));
}

function toListItem(d: Doc): StudentListItem {
  return { id: d.id, ...(d.data() as Omit<StudentRecord, "id">), accessLevel: "primary" };
}

export async function fetchStudentsPage(
  studentsColl: FirebaseFirestore.CollectionReference,
  params: StudentListQuery,
  /** The Students page (Office / Principal): keep the matching ids for a short time (shared by every server instance)
   *  so turning pages reads only that page's students, not the whole filtered roster again. */
  cache?: { collegeId: string }
): Promise<{ students: StudentListItem[]; total: number; orderedIds: string[]; mentorOptions: ReturnType<typeof mentorOptionsOf> }> {
  if (cache) {
    // The candidate roster depends on ONE filter only (candidateScope), so it is kept per college + that filter for 30 s for
    // the whole fleet - NOT per search term: typing a name used to read the whole roster again for every new term. Search,
    // mentor, entry, roll range and the other filters are applied in memory below, exactly as the uncached path does, and
    // each page then reads just its own students fresh, so a row never shows older data than the page you opened; only
    // WHICH students are candidates (and their order) can lag by the 30 s, or until a route that moves / adds / removes
    // students expires it. A very large roster is read live rather than stored (it would not fit the cache's item limit).
    const scope = candidateScope(params);
    const load = async (): Promise<EncodedRoster> => encodeRoster((await readCandidates(studentsColl, scope)).map((d) => ({ id: d.id, data: d.data() })));
    let live: EncodedRoster | null = null;
    const stored = await sharedCached<EncodedRoster & { oversized?: true }>(
      candidateRosterKey(cache.collegeId, scope), candidateTtlMs(),
      async () => {
        live = await load();
        // Too big for the cache's item limit: keep only a marker, and read live (as before this cache) until it shrinks.
        return live.ids.length > MAX_CACHED_CANDIDATES ? { ids: [], table: [], rows: [], oversized: true } : live;
      },
      [`students:${cache.collegeId}`],
      { localMs: 20_000 },
    );
    const encoded = stored.oversized ? (live ?? await load()) : stored;
    const candidates = decodeRoster(encoded);
    const otherwise = candidates.filter((c) => matchesRemaining(c.data, { ...params, mentor: "" }));
    const filtered = params.mentor ? otherwise.filter((c) => matchesMentor(c.data, params.mentor)) : otherwise;
    const ids = filtered.map((c) => c.id);
    const start = (params.page - 1) * params.pageSize;
    const pageIds = ids.slice(start, start + params.pageSize);
    const snaps = pageIds.length ? await studentsColl.firestore.getAll(...pageIds.map((id) => studentsColl.doc(id))) : [];
    return { students: snaps.filter((d) => d.exists).map((d) => toListItem(d as Doc)), total: ids.length, orderedIds: ids, mentorOptions: mentorOptionsOf(otherwise.map((c) => c.data)) };
  }

  // Every request - filtered or not - reads its candidates and sorts them in
  // memory. The unfiltered "just browse" request used to be a Firestore
  // `orderBy("name")` page, which can't express Year-Section-Regd. No order (and
  // silently leaves out any student saved without a `name`); one order for
  // every request also keeps pages consistent when filters change.
  const candidates = await resolveCandidates(studentsColl, params);
  // The Mentor picker's choices: the mentors of the students every OTHER filter matches.
  const otherwise = candidates.filter((d) => matchesRemaining(d.data(), { ...params, mentor: "" }));
  const filtered = params.mentor ? otherwise.filter((d) => matchesMentor(d.data(), params.mentor)) : otherwise;
  const start = (params.page - 1) * params.pageSize;
  return { students: filtered.slice(start, start + params.pageSize).map(toListItem), total: filtered.length, orderedIds: filtered.map((d) => d.id), mentorOptions: mentorOptionsOf(otherwise.map((d) => d.data())) };
}

/**
 * The students among `ids`, in the order asked - one document read per id. For the later pages of a list whose
 * ids the browser already holds (fetchStudentsPage's orderedIds), so turning a page doesn't re-read the roster.
 * An id that no longer exists is left out.
 */
export async function fetchStudentsByIds(
  studentsColl: FirebaseFirestore.CollectionReference,
  ids: string[]
): Promise<StudentListItem[]> {
  if (ids.length === 0) return [];
  const snaps = await studentsColl.firestore.getAll(...ids.map((id) => studentsColl.doc(id)));
  return snaps.filter((d) => d.exists).map((d) => toListItem(d as Doc));
}

/**
 * Every id matching the given filters, across every page - not just one. Used
 * only for the Students page's explicit "select all N matching" bulk-delete
 * action (never for the default listing), so choosing to select everything
 * that matches the current filters stays a deliberate, visible action rather
 * than something that happens implicitly.
 */
export async function fetchMatchingStudentIds(
  studentsColl: FirebaseFirestore.CollectionReference,
  params: Pick<StudentListQuery, "departments" | "year" | "years" | "course" | "search" | "entry" | "studentType" | "status" | "rollFrom" | "rollTo" | "coreDepartment" | "section" | "mentor">
): Promise<string[]> {
  const candidates = await resolveCandidates(studentsColl, params);
  return candidates.filter((d) => matchesRemaining(d.data(), params)).map((d) => d.id);
}

/** Every student record matching the given filters (full records, list order) - for the Principal / VP Students
 *  overview (number cards, section cards, quick filters), which counts the whole filtered roster. */
export async function fetchMatchingStudents(
  studentsColl: FirebaseFirestore.CollectionReference,
  params: Pick<StudentListQuery, "departments" | "year" | "years" | "course" | "search" | "studentType" | "status" | "rollFrom" | "rollTo" | "coreDepartment" | "section">
): Promise<StudentListItem[]> {
  const candidates = await resolveCandidates(studentsColl, params);
  return candidates.filter((d) => matchesRemaining(d.data(), params)).map(toListItem);
}

// ── Graduated students ───────────────────────────────────────────────────
// The Graduated view used to download EVERY student in the college and keep
// only status === "GRADUATED" in the browser. `status` is now the one
// structural filter pushed down to Firestore (a bare equality, so the automatic
// single-field index serves it - same reasoning as the top-of-file comment), so
// only graduates are read, and the browser gets exactly one page.
//
// Course/batch/search are applied in memory over that candidate set: a
// graduate's course and batch are labelled with an "Unspecified" bucket when
// blank (lib/students/graduates.ts), which an equality filter can't express.
//
// The list request also returns `orderedIds` - every matching id, in display
// order, and nothing else about them. Paging then needs no further candidate
// read: the client asks for just the ids of the page it wants
// (fetchGraduatesByIds) and Firestore reads exactly that many documents.

export interface GraduatesQuery {
  page: number;
  pageSize: number;
  /** Trimmed, lower-cased. "" means no search. Matches name, Regd. No or department. */
  search: string;
  /** A course label as in graduateFacets(). "" means every course. */
  course: string;
  /** A batch label as in graduateFacets(). "" means every batch. */
  batch: string;
}

export interface GraduatesPage {
  students: StudentListItem[];
  /** Graduates matching the filters. */
  total: number;
  /** Every graduate, ignoring the filters - the "N graduated total" figure. */
  overallTotal: number;
  /** Every matching id in display order, so later pages can be fetched by id. */
  orderedIds: string[];
  /** Drop-down options over every graduate, so they don't shrink as filters narrow. */
  facets: { courses: string[]; batches: string[] };
  page: number;
  pageSize: number;
  totalPages: number;
}

/** What the Graduated view searches, filters and orders by: [id, name, Regd. No, department, course, batch]. */
type GraduateRow = [string, string, string, string, string, string];

export async function fetchGraduatesPage(
  studentsColl: FirebaseFirestore.CollectionReference,
  params: GraduatesQuery,
  /** Keep a compact index of the graduates, shared by every server instance, so a repeat view reads only its page. */
  cache?: { collegeId: string }
): Promise<GraduatesPage> {
  // The full records, when this request had to read them.
  let records: Map<string, StudentListItem> | null = null;
  const load = async (): Promise<GraduateRow[]> => {
    const snap = await studentsColl.where("status", "==", "GRADUATED").get();
    const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StudentRecord, "id">), accessLevel: "primary" as const })) as StudentListItem[];
    records = new Map(items.map((s) => [s.id, s]));
    return items.sort(compareGraduates).map((s) => [
      s.id, String(s.name ?? ""), String(s.rollNumber ?? ""), String(s.department ?? ""),
      String(s.graduationCourseName ?? ""), String(s.graduationBatch ?? ""),
    ]);
  };
  let index: GraduateRow[] | null = null;
  if (cache) {
    // localMs 0: off Vercel this is a plain read, exactly as without a cache.
    const stored = await sharedCached<GraduateRow[] | { oversized: true }>(
      `graduateIndex|${cache.collegeId}`, GRADUATE_INDEX_TTL_MS,
      async () => {
        const rows = await load();
        index = rows;
        return rows.length > MAX_CACHED_CANDIDATES ? { oversized: true } : rows;
      },
      [`students:${cache.collegeId}`],
      { localMs: 0 },
    );
    if (Array.isArray(stored)) index = stored;
  }
  const all = (index ?? await load()).map(([id, name, rollNumber, department, graduationCourseName, graduationBatch]) =>
    ({ id, name, rollNumber, department, graduationCourseName, graduationBatch }));

  const filtered = all.filter((s) => {
    if (params.course && graduateCourseLabel(s) !== params.course) return false;
    if (params.batch && graduateBatchLabel(s) !== params.batch) return false;
    if (params.search) {
      const name = String(s.name ?? "").toLowerCase();
      const roll = String(s.rollNumber ?? "").toLowerCase();
      const dept = String(s.department ?? "").toLowerCase();
      if (!name.includes(params.search) && !roll.includes(params.search) && !dept.includes(params.search)) return false;
    }
    return true;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / params.pageSize));
  const page = Math.min(Math.max(1, params.page), totalPages);
  const start = (page - 1) * params.pageSize;
  const pageIds = filtered.slice(start, start + params.pageSize).map((s) => s.id);
  // Read above: use those records. From the cache: read just this page's documents, fresh.
  const read = records as Map<string, StudentListItem> | null;
  const students = read ? pageIds.map((id) => read.get(id)!) : await fetchGraduatesByIds(studentsColl, pageIds);
  return {
    students,
    total: filtered.length,
    overallTotal: all.length,
    orderedIds: filtered.map((s) => s.id),
    facets: graduateFacets(all),
    page,
    pageSize: params.pageSize,
    totalPages,
  };
}

/**
 * The graduates among `ids`, in the order asked - one document read per id.
 * An id that no longer exists, or whose student isn't (any longer) graduated,
 * is simply left out.
 */
export async function fetchGraduatesByIds(
  studentsColl: FirebaseFirestore.CollectionReference,
  ids: string[]
): Promise<StudentListItem[]> {
  if (ids.length === 0) return [];
  const snaps = await studentsColl.firestore.getAll(...ids.map((id) => studentsColl.doc(id)));
  const out: StudentListItem[] = [];
  for (const d of snaps) {
    if (!d.exists) continue;
    const data = d.data() as Omit<StudentRecord, "id">;
    if (data.status !== "GRADUATED") continue;
    out.push({ id: d.id, ...data, accessLevel: "primary" });
  }
  return out;
}

// ── CSV export ───────────────────────────────────────────────────────────
// Unlike the paginated listing above, export deliberately accepts MULTIPLE
// departments/courses/years at once (e.g. "every 1st and 2nd year B.Tech
// student across these 3 departments") - a combination the single-value
// pagination filters were never meant to express. An empty array for any of
// the three means "no filter on that dimension", not "match nothing".

export interface StudentExportQuery {
  /** Trimmed, lower-cased. "" means no search. */
  search: string;
  /** Exact department names; matches department OR secondaryDepartment. [] means every department. */
  departments: string[];
  /** Exact course names. [] means every course. */
  courses: string[];
  /** [] means every year. */
  years: number[];
  /** Exact statuses (REGULAR, DETAINED, ...). Absent / [] = every status. */
  statuses?: string[];
}

// A row cap protects against an unbounded read/response for a college with an
// unusually large roster and no filters at all - well beyond any real
// college's headcount, so it should never actually bind in practice.
const EXPORT_ROW_CAP = 5000;

function matchesExportFilters(
  data: FirebaseFirestore.DocumentData,
  opts: Pick<StudentExportQuery, "search" | "courses" | "years" | "statuses">
): boolean {
  if (opts.years.length > 0 && !opts.years.includes(Number(data.year))) return false;
  if (opts.statuses?.length && !opts.statuses.includes(String(data.status || "REGULAR"))) return false;
  if (opts.courses.length > 0 && !opts.courses.includes(String(data.course ?? ""))) return false;
  if (opts.search) {
    const name = String(data.name ?? "").toLowerCase();
    const roll = String(data.rollNumber ?? "").toLowerCase();
    const email = String(data.email ?? "").toLowerCase();
    if (!name.includes(opts.search) && !roll.includes(opts.search) && !email.includes(opts.search)) return false;
  }
  return true;
}

export async function fetchStudentsForExport(
  studentsColl: FirebaseFirestore.CollectionReference,
  params: StudentExportQuery
): Promise<{ students: StudentListItem[]; total: number; truncated: boolean }> {
  let candidates: Doc[];
  if (params.departments.length > 0) {
    const [byDept, bySecondary] = await Promise.all([
      whereIn(studentsColl, "department", params.departments).get(),
      whereIn(studentsColl, "secondaryDepartment", params.departments).get(),
    ]);
    candidates = dedupeAndSortByName([...byDept.docs, ...bySecondary.docs]);
  } else {
    candidates = dedupeAndSortByName((await studentsColl.get()).docs);
  }

  const filtered = candidates.filter((d) => matchesExportFilters(d.data(), params));
  const truncated = filtered.length > EXPORT_ROW_CAP;
  const limited = truncated ? filtered.slice(0, EXPORT_ROW_CAP) : filtered;
  return { students: limited.map(toListItem), total: filtered.length, truncated };
}
