// What has to happen AFTER a student or faculty record is written, in one place, so no writer forgets a step or runs it
// before the write. A route notes what changed as it goes and calls run() in a `finally`: a request that only part-wrote
// is followed up too. A step that fails is logged and does not stop the others - the record is already saved, so failing
// the request would tell the person it was not.
import type { Firestore } from "firebase-admin/firestore";
import { expireDisplayNames } from "@/lib/faculty/displayNameDirectory";
import { getAdminDb } from "@/lib/firebase/admin";
import { endMemberships } from "@/lib/functionalUnits/endMembership";
import { syncGatePasses, syncGatePassesOfStudents } from "@/lib/gatePasses/keepCurrent";
import { invalidateSectionCountCache } from "@/lib/students/sectionCounts";

export interface Actor { uid: string; name: string }

async function step(name: string, work: () => unknown): Promise<void> {
  try {
    await work();
  } catch (err) {
    console.error(`[postWrite] ${name}`, err);
  }
}

export class StudentPostWrite {
  private lists?: string;
  private passes = new Map<string, Set<string> | "all">();
  private left: { collegeId: string; ids: string[]; by: Actor; reason: string }[] = [];

  /** Who is listed, or their order or counts, changed: clears the section counts, saved rosters and shared student lists. */
  listsChanged(collegeId: string): void {
    this.lists = collegeId;
  }

  /** Today's gate passes copy the student's record. "all" when the write was college-wide. */
  gatePasses(collegeId: string, students: readonly string[] | "all"): void {
    const now = this.passes.get(collegeId);
    if (students === "all") this.passes.set(collegeId, "all");
    else if (now !== "all") this.passes.set(collegeId, new Set([...(now ?? []), ...students]));
  }

  /** Graduated / discontinued students leave their functional unit. */
  leftCollege(collegeId: string, studentIds: readonly string[], by: Actor, reason: string): void {
    if (studentIds.length > 0) this.left.push({ collegeId, ids: [...studentIds], by, reason });
  }

  /** Does everything noted so far, once. Safe to call with nothing noted. */
  async run(db?: Firestore): Promise<void> {
    const { lists, passes, left } = this;
    this.lists = undefined;
    this.passes = new Map();
    this.left = [];
    const store = () => db ?? getAdminDb();
    if (lists) await step("student lists", () => invalidateSectionCountCache(lists));
    for (const [collegeId, who] of passes) {
      await step("gate passes", () => who === "all"
        ? syncGatePasses(store(), collegeId, () => true)
        : syncGatePassesOfStudents(store(), collegeId, [...who]));
    }
    for (const l of left) {
      await step("unit membership", () => endMemberships(store(), l.collegeId, l.ids.map((id) => `S_${id}`), l.by, l.reason));
    }
  }
}

/** The same for faculty records: the display-name directory, and leaving a unit on Resigned / Retired. */
export async function afterFacultyWrite(
  collegeId: string,
  left?: { db: Firestore; uids: readonly string[]; by: Actor; reason: string },
): Promise<void> {
  await step("display names", () => expireDisplayNames(collegeId));
  if (left) await step("unit membership", () => endMemberships(left.db, collegeId, left.uids, left.by, left.reason));
}
