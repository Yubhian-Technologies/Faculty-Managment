import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { notify, notifyRole } from "@/lib/notify";
import type { PublicationStatus } from "@/types";
import type { RoleSeat } from "@/types/roleSeats";

// Research & Innovation review chain:
//
//   faculty submits -> department's R&D Coordinator (COORDINATOR_REVIEW)
//                   -> R&D (PENDING) -> APPROVED
//
// The coordinator can edit the record, forward it to R&D, send it back to the
// submitter for changes (SENT_BACK) or reject it. A department with no
// coordinator seat filled - or a coordinator submitting their own record -
// skips the coordinator step so nothing gets stuck. Nothing skips R&D: every
// record, whoever entered it, is verified before it counts as official.

export interface ReviewableModule {
  /** Firestore collection under colleges/{collegeId}. */
  collection: string;
  label: string;
  /** Route segment, matches RESEARCH_MODULES / the faculty module page. */
  slug: string;
}

export const REVIEWABLE_MODULES: Record<string, ReviewableModule> = {
  "publications": { collection: "publications", label: "Publication", slug: "publications" },
  // One record per person, keyed by the owner's uid rather than a random id -
  // the coordinator queue addresses records by id either way.
  "research-profiles": { collection: "researchProfileRequests", label: "Research Profile", slug: "research-profiles" },
  "citation-metrics": { collection: "citationMetricsRequests", label: "Citation Metrics", slug: "citation-metrics" },
  "consultancy-projects": { collection: "consultancyProjects", label: "Consultancy Project", slug: "consultancy-projects" },
  "seed-funding": { collection: "seedFundingProjects", label: "Seed Funding", slug: "seed-funding" },
  "sponsored-projects": { collection: "sponsoredProjects", label: "Sponsored Project", slug: "sponsored-projects" },
  "discovery-innovation": { collection: "discoveryInnovations", label: "Discovery & Innovation (IPR)", slug: "discovery-innovation" },
  "phd-supervision": { collection: "phdSupervisions", label: "Ph.D. Supervision", slug: "phd-supervision" },
  "research-services": { collection: "researchServices", label: "Research Service", slug: "research-services" },
  "hackathons": { collection: "hackathons", label: "Hackathon / Competition", slug: "hackathons" },
  "innovations": { collection: "innovations", label: "Innovation", slug: "innovations" },
};

/**
 * What to call a record in the review queue.
 *
 * The nine list-style modules each carry their own `title`. The two per-person
 * singletons (Research Profile, Citation Metrics) have none - they are a set of
 * identifiers or numbers - so they describe themselves from their content
 * rather than reading "(untitled)". Kept here beside the module registry, so
 * the queue page needs to know nothing about any module's shape.
 */
export function recordTitle(module: string, rec: Record<string, unknown>): string {
  const str = (k: string) => (typeof rec[k] === "string" ? (rec[k] as string).trim() : "");
  const title = str("title");
  if (title) return title;

  if (module === "research-profiles") {
    const id = ["orcidId", "scopusAuthorId", "researcherId", "googleScholarId", "irinsProfile"]
      .map(str).find(Boolean);
    return id ? `Researcher IDs - ${id}` : "Researcher IDs";
  }
  if (module === "citation-metrics") {
    const num = (k: string) => (typeof rec[k] === "number" ? (rec[k] as number) : undefined);
    const citations = num("totalCitations");
    const hIndex = num("hIndex");
    if (citations === undefined && hIndex === undefined) return "Citation metrics";
    return `Citations ${citations ?? "-"}, h-index ${hIndex ?? "-"}`;
  }
  return REVIEWABLE_MODULES[module]?.label ?? "(untitled)";
}

// Records still with the coordinator, or returned to the submitter, are not
// R&D's to see yet - they only enter R&D's queue once forwarded.
export function isVisibleToRnD(status: string | undefined): boolean {
  return status !== "COORDINATOR_REVIEW" && status !== "SENT_BACK";
}

// A submitter may fix and resubmit a record that was rejected or sent back.
export function isResubmittable(status: string | undefined): boolean {
  return status === "REJECTED" || status === "SENT_BACK";
}

const sameDept = (a: string | undefined, b: string | undefined) =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

async function coordinatorSeats(db: Firestore, collegeId: string): Promise<RoleSeat[]> {
  const snap = await db.collection("colleges").doc(collegeId).collection("roleSeats")
    .where("role", "==", "RND_COORDINATOR").get();
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }) as RoleSeat)
    .filter((s) => s.isActive !== false);
}

/** Department names this person coordinates R&D for (empty if none). */
export async function getCoordinatorDepartments(db: Firestore, collegeId: string, uid: string): Promise<string[]> {
  const seats = await coordinatorSeats(db, collegeId);
  return seats
    .filter((s) => s.holderUid === uid && s.departmentName)
    .map((s) => s.departmentName as string);
}

/**
 * A department and the parents it hangs off, nearest first.
 *
 * A sub-department (`parentDepartmentId` set) usually owns no coordinator seat
 * of its own - the seat sits on the parent branch, exactly as a sub-department
 * owns no `courses` doc. Walking up means a sub-department's faculty reach the
 * branch's coordinator instead of skipping the step. Resolved from the
 * college's own `departments` collection, so no department name or nesting
 * depth is assumed anywhere.
 */
async function departmentChain(
  db: Firestore, collegeId: string, department: string
): Promise<{ id?: string; name: string }[]> {
  type Dept = { id: string; name?: string; parentDepartmentId?: string };
  const snap = await db.collection("colleges").doc(collegeId).collection("departments").get();
  const docs: Dept[] = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Dept, "id">) }));
  let cur = docs.find((d) => sameDept(d.name, department));
  // Not a department on record (a legacy free-text value): match by name alone.
  if (!cur) return [{ name: department }];
  const chain: { id?: string; name: string }[] = [];
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id); // a mis-set parent can't spin this forever
    chain.push({ id: cur.id, name: cur.name ?? department });
    cur = cur.parentDepartmentId ? docs.find((d) => d.id === cur!.parentDepartmentId) : undefined;
  }
  return chain;
}

/**
 * The coordinator who reviews a submission from `department`, and the
 * department their seat is filed under - which is what the record stores, so
 * the queue that scopes them to their seat finds it again.
 *
 * Seats are matched on `departmentId` first (a rename moves the name, never the
 * id) and on name only for a legacy seat saved without one.
 */
export async function findDepartmentCoordinator(
  db: Firestore, collegeId: string, department: string
): Promise<{ uid: string; name: string; department: string } | null> {
  const seats = await coordinatorSeats(db, collegeId);
  if (seats.length === 0) return null;
  for (const level of await departmentChain(db, collegeId, department)) {
    const seat = seats.find((s) => s.holderUid
      && (level.id && s.departmentId ? s.departmentId === level.id : sameDept(s.departmentName, level.name)));
    if (seat?.holderUid) {
      return { uid: seat.holderUid, name: seat.holderName ?? "", department: seat.departmentName ?? level.name };
    }
  }
  return null;
}

async function resolveSubmitterDepartment(db: Firestore, collegeId: string, uid: string): Promise<string | undefined> {
  const college = db.collection("colleges").doc(collegeId);
  const facultySnap = await college.collection("facultyMembers").where("userUid", "==", uid).limit(1).get();
  const fromFaculty = (facultySnap.docs[0]?.data() as { department?: string } | undefined)?.department;
  if (fromFaculty) return fromFaculty;
  const userSnap = await college.collection("users").doc(uid).get();
  return (userSnap.data() as { department?: string } | undefined)?.department || undefined;
}

export interface SubmissionRoute {
  status: PublicationStatus;
  /** Department whose coordinator reviews this - stored so they can be scoped to it. */
  reviewDepartment?: string;
  coordinatorUid?: string;
}

/**
 * Where a fresh (or resubmitted) record goes first.
 *
 * EVERY record is verified - no one's submission is born official, R&D's own
 * included. R&D's used to skip straight to APPROVED; it now lands in the same
 * Pending Verification queue, which R&D then approves for themselves.
 *
 * What `isRnD` still decides is the COORDINATOR step: a record entered by R&D
 * (their own, or one they recorded for someone else) goes directly to R&D's
 * queue rather than waiting for a department coordinator to forward it to the
 * person who would have reviewed it anyway.
 */
export async function resolveSubmissionRoute(
  db: Firestore, collegeId: string, submitterUid: string, isRnD: boolean
): Promise<SubmissionRoute> {
  if (isRnD) return { status: "PENDING" };
  const department = await resolveSubmitterDepartment(db, collegeId, submitterUid);
  if (!department) return { status: "PENDING" };
  const coordinator = await findDepartmentCoordinator(db, collegeId, department);
  if (!coordinator || coordinator.uid === submitterUid) return { status: "PENDING", reviewDepartment: department };
  // The seat's own department, not the submitter's: a sub-department's record
  // is reviewed by the branch coordinator, so it must be filed where that
  // coordinator's queue looks (see getCoordinatorDepartments).
  return { status: "COORDINATOR_REVIEW", reviewDepartment: coordinator.department, coordinatorUid: coordinator.uid };
}

/** Fields to spread into a document write so it carries its routing. */
export function routeFields(route: SubmissionRoute): Record<string, unknown> {
  return {
    ...(route.reviewDepartment ? { reviewDepartment: route.reviewDepartment } : {}),
    ...(route.coordinatorUid ? { coordinatorUid: route.coordinatorUid } : {}),
  };
}

/** Tells whoever reviews next - the coordinator, or R&D when there is none. */
export async function notifyReviewer(
  db: Firestore, collegeId: string, route: SubmissionRoute,
  n: { type: string; title: string; message: string; rndLink: string }
): Promise<void> {
  if (route.status === "COORDINATOR_REVIEW" && route.coordinatorUid) {
    await notify(db, collegeId, route.coordinatorUid, n.type, n.title, n.message, "/rnd-coordinator");
  } else if (route.status === "PENDING") {
    await notifyRole(db, collegeId, "R_AND_D", n.type, n.title, n.message, n.rndLink);
  }
}

/**
 * When a department gets an R&D Coordinator, everything of that department still waiting with R&D (PENDING, never
 * seen by a coordinator, never decided) goes to the coordinator's "To review" list first - including records R&D
 * entered for staff and records saved before the seat existed - and reaches R&D only once forwarded. Records of a
 * department with no coordinator, and the coordinator's own records, are left with R&D. Best-effort: the seat
 * assignment never fails because of it. Returns how many records moved.
 */
export async function routePendingToCoordinator(db: Firestore, collegeId: string, coordinatorUid: string): Promise<number> {
  const college = db.collection("colleges").doc(collegeId);
  const seats = await coordinatorSeats(db, collegeId);
  if (!seats.some((s) => s.holderUid === coordinatorUid)) return 0;
  type Dept = { id: string; name?: string; parentDepartmentId?: string };
  const depts: Dept[] = (await college.collection("departments").get()).docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Dept, "id">) }));
  const coordinatorOf = (department: string) => {
    let cur = depts.find((d) => sameDept(d.name, department));
    const chain: { id?: string; name: string }[] = [];
    if (!cur) chain.push({ name: department });
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.push({ id: cur.id, name: cur.name ?? department });
      cur = cur.parentDepartmentId ? depts.find((d) => d.id === cur!.parentDepartmentId) : undefined;
    }
    for (const level of chain) {
      const seat = seats.find((s) => s.holderUid
        && (level.id && s.departmentId ? s.departmentId === level.id : sameDept(s.departmentName, level.name)));
      if (seat?.holderUid) return { uid: seat.holderUid, department: seat.departmentName ?? level.name };
    }
    return null;
  };
  const ownerDept = new Map<string, string>();
  const departmentOf = async (uid: string) => {
    if (ownerDept.has(uid)) return ownerDept.get(uid)!;
    const dept = (await resolveSubmitterDepartment(db, collegeId, uid)) ?? "";
    ownerDept.set(uid, dept);
    return dept;
  };

  const moves: { ref: FirebaseFirestore.DocumentReference; fields: Record<string, unknown> }[] = [];
  for (const cfg of Object.values(REVIEWABLE_MODULES)) {
    const snap = await college.collection(cfg.collection).where("status", "==", "PENDING").get();
    for (const d of snap.docs) {
      const r = d.data() as { uid?: string; reviewDepartment?: string; coordinatorReviewedAt?: unknown; reviewedAt?: unknown };
      if (r.coordinatorReviewedAt || r.reviewedAt) continue;
      const ownerUid = r.uid || d.id;
      const dept = r.reviewDepartment || (await departmentOf(ownerUid));
      if (!dept) continue;
      const coord = coordinatorOf(dept);
      if (!coord || coord.uid !== coordinatorUid || coord.uid === ownerUid) continue;
      moves.push({ ref: d.ref, fields: { status: "COORDINATOR_REVIEW", reviewDepartment: coord.department, coordinatorUid: coord.uid, updatedAt: new Date() } });
    }
  }
  for (let i = 0; i < moves.length; i += 400) {
    const batch = db.batch();
    for (const m of moves.slice(i, i + 400)) batch.update(m.ref, m.fields);
    await batch.commit();
  }
  if (moves.length > 0) {
    await notify(db, collegeId, coordinatorUid, "RESEARCH_PENDING_VERIFICATION", "Records are waiting for your review",
      `${moves.length} record${moves.length === 1 ? "" : "s"} from your department now wait in To review. Check them, then forward them to R&D.`, "/rnd-coordinator");
  }
  return moves.length;
}

/**
 * After a faculty member moves to another department: their research records still waiting for review (waiting with
 * the old coordinator, or forwarded to R&D but not yet decided) go to the NEW department's coordinator, or stay with
 * R&D when that department has none. Decided records (approved / rejected) and everything already recorded are left
 * as they are. Best-effort - the transfer never fails because of it. Returns how many records moved.
 */
export async function rerouteOwnerRecords(db: Firestore, collegeId: string, ownerUid: string): Promise<number> {
  const college = db.collection("colleges").doc(collegeId);
  const route = await resolveSubmissionRoute(db, collegeId, ownerUid, false);
  const fields: Record<string, unknown> = {
    status: route.status,
    updatedAt: new Date(),
    ...(route.reviewDepartment ? { reviewDepartment: route.reviewDepartment } : { reviewDepartment: FieldValue.delete() }),
    coordinatorUid: route.coordinatorUid ?? FieldValue.delete(),
  };
  const moves: FirebaseFirestore.DocumentReference[] = [];
  for (const cfg of Object.values(REVIEWABLE_MODULES)) {
    const col = college.collection(cfg.collection);
    const [byUid, byId] = await Promise.all([col.where("uid", "==", ownerUid).get(), col.doc(ownerUid).get()]);
    const docs = [...byUid.docs, ...(byId.exists && !byUid.docs.some((d) => d.id === byId.id) ? [byId] : [])];
    for (const d of docs) {
      const r = d.data() as { status?: string; reviewedAt?: unknown; uid?: string } | undefined;
      if (!r || (r.uid && r.uid !== ownerUid)) continue;
      if ((r.status !== "PENDING" && r.status !== "COORDINATOR_REVIEW") || r.reviewedAt) continue;
      moves.push(d.ref);
    }
  }
  for (let i = 0; i < moves.length; i += 400) {
    const batch = db.batch();
    for (const ref of moves.slice(i, i + 400)) batch.update(ref, fields);
    await batch.commit();
  }
  if (moves.length > 0 && route.status === "COORDINATOR_REVIEW" && route.coordinatorUid) {
    await notify(db, collegeId, route.coordinatorUid, "RESEARCH_PENDING_VERIFICATION", "Records are waiting for your review",
      `${moves.length} research record${moves.length === 1 ? "" : "s"} of a faculty member who joined your department wait in To review.`, "/rnd-coordinator");
  }
  return moves.length;
}
