import type { Firestore } from "firebase-admin/firestore";
import { ZodError } from "zod";
import { APPROVAL_COLLECTION, ApprovalError, chainMembers, isTypeDisabled, resolveLimits, resolveRoute } from "@/lib/approvals";
import { istDateKey } from "@/lib/attendance/istTime";
import { findOnDutyClash } from "@/lib/studentAttendance/onDuty";
import type { StudentRecord } from "@/types";
import { academicDateWindow } from "./calendarWindow";
import { categoryTypeKeys, findCategory } from "./categories";
import { buildIndexFields } from "./indexFields";
import { requestClassDays } from "./classDays";
import { getFacultyIdCandidates } from "@/lib/faculty/resolveFacultyMemberId";
import { loadStudentByUid, loadStudentsByIds } from "@/lib/students/loadStudents";
import { loadYearRules, yearOwnerOf } from "@/lib/departments/yearOwnership";
import { headsRequest, ownershipOf, type SectionOwner } from "./directory";
import { loadPermissionConfig } from "./configStore";
import { loadGuide } from "./guide";
import {
  buildChain, checkLimits, keepApprovers, normalizePeriodsByDate, periodsOn, periodsOverlap, resolveProofDue, resolveProofLater, resolveStageHours, facultyPermissionInputSchema, hasEarlierPendingOverlap, isLate, isOwnProofUrl, ownProofBucket, mayRequest, noticeHours, resolveRequesters, permissionInputSchema, resolveProofRequired,
  type PermissionInput,
} from "./rules";
import {
  DEFAULT_LIMITS, defaultRoute,
  type ActingUser, type PermissionPayload, type PermissionRequest, type PermissionRequesterType, type PermissionStudentRef,
} from "./types";
import { isProofOpen } from "./lifecycle";
import { openRequestsOfStudents } from "./queries";
import { ctxOf, engine } from "./wiring";
import { dmy } from "@/lib/utils";

// Use-case: raise a permission request (a student for themselves, or faculty for a
// group). Validates everything first, then submits one request per approving department.

const invalid = (message: string) => new ApprovalError("INVALID", message, 400);

function parse<T>(run: () => T): T {
  try { return run(); } catch (err) {
    if (err instanceof ZodError) throw invalid(err.issues[0]?.message ?? "Invalid request");
    throw err;
  }
}

const refOf = (id: string, s: StudentRecord): PermissionStudentRef => ({
  id, ...(s.uid ? { uid: s.uid } : {}), ...(s.mentorUid ? { mentorUid: s.mentorUid } : {}), ...(s.courseId ? { courseId: s.courseId } : {}), rollNumber: s.rollNumber, name: s.name, department: s.department, year: s.year, section: s.section,
});

/** A student raises a request for themselves. */
export async function createStudentRequest(db: Firestore, user: ActingUser, raw: unknown): Promise<PermissionRequest> {
  const input = parse(() => permissionInputSchema.parse(raw));
  const student = await loadStudentByUid(db, user.collegeId, user.uid);
  if (!student) throw invalid("Your login isn't linked to a student record yet. Contact your College Office.");
  const [req] = await createRequests(db, user, "STUDENT", input, [student]);
  return req;
}

/** A faculty member raises one request for a group of students (one per department the group spans). */
export async function createFacultyRequests(db: Firestore, user: ActingUser, raw: unknown): Promise<PermissionRequest[]> {
  const parsed = parse(() => facultyPermissionInputSchema.parse(raw));
  const ids = Array.from(new Set(parsed.studentIds));
  const students = await loadStudentsByIds(db, user.collegeId, ids);
  if (students.length !== ids.length) throw invalid("One or more selected students weren't found");
  return createRequests(db, user, "FACULTY", parsed, students);
}

async function createRequests(
  db: Firestore, user: ActingUser, type: PermissionRequesterType, input: PermissionInput,
  students: (StudentRecord & { id: string })[]
): Promise<PermissionRequest[]> {
  const notRegular = students.find((s) => s.status !== "REGULAR");
  if (notRegular) throw invalid(`${notRegular.name} isn't an active (regular) student`);

  const config = await loadPermissionConfig(db, user.collegeId);
  if (!config.enabled) throw invalid("Student permissions aren't switched on for this college");
  const category = findCategory(input.categoryId);
  if (!category) throw invalid("Choose a valid permission type");
  const typeKeys = categoryTypeKeys(category);
  // Proof must be a file this module uploaded for this college - never an arbitrary link.
  if (input.proof.some((f) => !isOwnProofUrl(f.url, user.collegeId, user.uid, ownProofBucket()))) throw invalid("Proof must be uploaded through this form");

  const guide = input.guideUid ? await loadGuide(db, user.collegeId, input.guideUid) : null;
  // An internal event needs no proof, neither now nor after it, whatever the type is set to.
  const internal = input.eventLocation === "INTERNAL";

  // Group by the department that owns each student's section AND the HOD that owns their year: that is who approves.
  const cache = new Map<string, SectionOwner>();
  const rules = await loadYearRules(db, user.collegeId);
  const groups = new Map<string, { department: string; owner: string; students: PermissionStudentRef[]; inchargeUid?: string }>();
  const inchargeOf = new Map<string, string | undefined>();
  for (const s of students) {
    const own = await ownershipOf(db, user.collegeId, s, cache);
    const owner = yearOwnerOf(rules, own.department, s);
    const key = `${own.department}|${owner}`;
    const g = groups.get(key) ?? { department: own.department, owner, students: [], inchargeUid: own.inchargeUid };
    g.students.push(refOf(s.id, s));
    inchargeOf.set(s.id, own.inchargeUid);
    groups.set(key, g);
  }

  const hours = noticeHours(new Date(), input.fromDate);
  const eng = engine(db);

  // A faculty group whose route asks the class incharge or the mentor becomes one request per incharge / mentor, so
  // each of them decides only their own students.
  const ownIds = new Set(await getFacultyIdCandidates(db, user.collegeId, user.uid));
  const approverGroups = [...groups.values()].flatMap((g) => {
    if (type !== "FACULTY") return [g];
    const asked = chainMembers(resolveRoute(config, defaultRoute, { department: g.department, requesterType: type, typeKeys }));
    const byIncharge = asked.includes("CLASS_INCHARGE"), byMentor = asked.includes("MENTOR");
    if (!byIncharge && !byMentor) return [g];
    const parts = new Map<string, typeof g>();
    for (const ref of g.students) {
      const inchargeUid = byIncharge ? inchargeOf.get(ref.id) : undefined;
      const key = `${inchargeUid ?? ""}|${byMentor ? ref.mentorUid ?? "" : ""}`;
      const part = parts.get(key) ?? { ...g, students: [], inchargeUid };
      part.students.push(ref);
      parts.set(key, part);
    }
    return [...parts.values()];
  });

  // Validate every group BEFORE submitting any, so a request that spans departments
  // is accepted or refused as a whole rather than half-created.
  const prepared = [];
  for (const g of approverGroups) {
    const { department } = g;
    const members = new Set(g.students.map((s) => s.id));
    const groupStudents = students.filter((s) => members.has(s.id));
    const calendarDays = await requestClassDays(db, user.collegeId, input.fromDate, input.toDate, groupStudents, department);
    if (calendarDays.length === 0) throw invalid("There are no class days between those dates");
    const { periods, periodsByDate } = normalizePeriodsByDate(input.periodsByDate, calendarDays, input.periods);
    const layers = [config.departments?.[department]?.override?.limits, config.college?.limits];
    if (!mayRequest(resolveRequesters(layers, typeKeys), user.roles)) throw invalid("Your role can't raise this type of permission");
    const resolved = resolveLimits(config, DEFAULT_LIMITS, department);
    const proofLater = !internal && resolveProofLater(layers, typeKeys);
    const proofRequired = internal || proofLater ? false : resolveProofRequired(layers, typeKeys);
    const limits = { ...resolved, proofRequired };
    const calendar = await academicDateWindow(db, user.collegeId, groupStudents);
    const errors = checkLimits(input, limits, { studentCount: g.students.length, typeDisabled: isTypeDisabled(config, department, typeKeys), today: istDateKey(), calendar, classDays: calendarDays.length });
    if (errors.length) throw invalid(errors.join(". "));
    const clash = await findClash(db, user.collegeId, department, g.students, calendarDays, { periods, periodsByDate });
    if (clash) throw invalid(`${clash.name} already has a permission covering ${dmy(clash.date)}`);

    const holds = { isHodOfDepartment: await headsRequest(db, user.collegeId, user.uid, user.roles, { scope: department, payload: { students: g.students } }), isVicePrincipal: user.roles.includes("VICE_PRINCIPAL"), isPrincipal: user.roles.includes("PRINCIPAL") };
    // The mentor every student of this request shares (a student's own request: theirs).
    const sharedMentor = g.students.every((s) => s.mentorUid === g.students[0].mentorUid) ? g.students[0].mentorUid : undefined;
    // Nobody approves their own request: the requester's own incharge / mentor / specific-faculty level is left out too.
    const mentorUid = sharedMentor && sharedMentor !== user.uid ? sharedMentor : undefined;
    const inchargeUid = g.inchargeUid && !ownIds.has(g.inchargeUid) ? g.inchargeUid : undefined;
    const chosen = layers.map((l) => l?.delegatedFaculty).find((f) => f?.uid);
    const delegated = chosen && chosen.uid !== user.uid ? chosen : undefined;
    let chain;
    try {
      // Drop levels that cannot be reached: a class with no incharge, and the retired Designated Faculty level (nobody is ever
      // recorded for it). If nothing is left the department's HOD decides, so a request is never left with nobody to answer it.
      const route = keepApprovers(resolveRoute(config, defaultRoute, { department, requesterType: type, typeKeys }),
        (s) => (s !== "DELEGATED_FACULTY" || !!delegated) && (s !== "MENTOR" || !!mentorUid) && (s !== "CLASS_INCHARGE" || !!inchargeUid));
      chain = buildChain(route.length > 0 ? route : ["HOD"], holds);
    } catch (e) { throw invalid(e instanceof Error ? e.message : "No approver available"); }
    const stageHours = resolveStageHours(layers, chain);
    const approvers = chainMembers(chain);

    const customLabel = input.otherCategory?.trim();
    const payload: PermissionPayload = {
      categoryId: category.id, groupId: category.groupId, categoryLabel: customLabel || category.label,
      ...(customLabel ? { otherCategory: customLabel } : {}),
      title: input.title, description: input.description, eventLocation: input.eventLocation, ...(guide ?? {}), ...(input.venue ? { venue: input.venue } : {}),
      fromDate: input.fromDate, toDate: input.toDate, periods, ...(periodsByDate ? { periodsByDate } : {}), coverageDates: calendarDays,
      students: g.students, studentUids: g.students.flatMap((s) => (s.uid ? [s.uid] : [])), ...buildIndexFields(g.students, g.owner), proof: input.proof,
      late: isLate(hours, limits.advanceNoticeHours), noticeHours: hours,
      ...((type === "STUDENT" || approvers.includes("CLASS_INCHARGE")) && inchargeUid ? { inchargeUid } : {}),
      ...(proofLater ? { proofLater: true } : {}),
      proofDue: resolveProofDue(layers, typeKeys),
      ...(approvers.includes("MENTOR") && mentorUid ? { mentorUid } : {}),
      ...(approvers.includes("DELEGATED_FACULTY") && delegated ? { delegatedFacultyUid: delegated.uid, delegatedFacultyName: delegated.name } : {}),
    };
    prepared.push({ department, chain, stageHours, payload });
  }

  const out: PermissionRequest[] = [];
  let duplicate: string | null = null;
  // Saved together: a failure can never leave some departments' requests raised and others not.
  const saved = await eng.submitMany(ctxOf(db, user), prepared.map((p) => ({
    collegeId: user.collegeId, scope: p.department, requester: { uid: user.uid, name: user.name, type }, payload: p.payload, chain: p.chain, stageHours: p.stageHours,
  })));
  for (const [index, p] of prepared.entries()) {
    const req = saved[index];
    // The "already covered?" check above and the save are separate steps, so a double-click (or two people) can slip two
    // requests through. Re-check now that this one exists: of two racing requests exactly one backs off.
    const pending = await openRequestsOfStudents(db, user.collegeId, p.payload.studentIds ?? p.payload.students.map((s) => s.id));
    // "First" is the order the database stored them in, not the time each was stamped: a request stamped earlier can be
    // written later, and then neither side would see an earlier one.
    const stored = await storedAt(db, user.collegeId, [req.id, ...pending.map((r) => r.id)]);
    const ordered = pending.map((r) => ({ ...r, createdAt: stored.get(r.id) ?? r.createdAt }));
    if (hasEarlierPendingOverlap({ id: req.id, createdAt: stored.get(req.id) ?? req.createdAt, coverageDates: p.payload.coverageDates, studentIds: p.payload.students.map((s) => s.id), periods: p.payload.periods, periodsByDate: p.payload.periodsByDate }, ordered)) {
      await eng.cancel(ctxOf(db, user), { collegeId: user.collegeId, id: req.id, actor: { uid: user.uid, name: user.name }, remark: "Duplicate of an earlier request" });
      duplicate = p.payload.title;
      continue;
    }
    out.push(req);
  }
  if (out.length === 0 && duplicate) throw invalid("These students already have a permission request covering those days");
  return out;
}

/** When the database stored each request, as a sortable string. */
async function storedAt(db: Firestore, collegeId: string, ids: string[]): Promise<Map<string, string>> {
  const col = db.collection("colleges").doc(collegeId).collection(APPROVAL_COLLECTION);
  const snaps = await db.getAll(...ids.map((id) => col.doc(id)));
  return new Map(snaps.flatMap((s) => (s.createTime ? [[s.id, `${String(s.createTime.seconds).padStart(12, "0")}.${String(s.createTime.nanoseconds).padStart(9, "0")}`] as const] : [])));
}

/** Is any of these students already covered - approved on duty, or in a pending request - on one of `dates`? */
export async function findClash(
  db: Firestore, collegeId: string, department: string, students: PermissionStudentRef[], dates: string[],
  mine: { periods: "ALL" | number[]; periodsByDate?: Record<string, "ALL" | number[]> },
  /** An edit compares against every OTHER request: the one being changed must not clash with itself. */
  excludeId?: string
) {
  // Each day is judged against that day's own periods, but days with the SAME periods are read together: one batched read per
  // distinct set of periods (most requests have one), not one read per day - a year-long internship was ~300 sequential reads.
  // The earliest clashing day is still the one reported.
  const studentIds = students.map((s) => s.id);
  const groups = new Map<string, { periods: "ALL" | number[]; dates: string[] }>();
  for (const d of dates) {
    const periods = periodsOn(mine, d);
    const key = periods === "ALL" ? "ALL" : periods.join(",");
    const group = groups.get(key) ?? { periods, dates: [] };
    group.dates.push(d);
    groups.set(key, group);
  }
  const hits = await Promise.all([...groups.values()].map((g) => findOnDutyClash(db, collegeId, g.dates, studentIds, g.periods)));
  const onDuty = hits.filter((h): h is NonNullable<typeof h> => !!h).sort((a, b) => dates.indexOf(a.date) - dates.indexOf(b.date))[0];
  if (onDuty) return { name: students.find((s) => s.id === onDuty.studentId)?.name ?? onDuty.studentId, date: onDuty.date };

  const ids = new Set(students.map((s) => s.id));
  const wanted = new Set(dates);
  const pending = await openRequestsOfStudents(db, collegeId, Array.from(ids));
  for (const r of pending) {
    if (r.id === excludeId) continue;
    if (r.status !== "PENDING" && !isProofOpen(r)) continue;
    const date = r.payload.coverageDates.find((d) => wanted.has(d) && periodsOverlap(periodsOn(mine, d), periodsOn(r.payload, d)));
    const hit = date && r.payload.students.find((s) => ids.has(s.id));
    if (hit) return { name: hit.name, date: date! };
  }
  return null;
}
