import type { Firestore } from "firebase-admin/firestore";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { hodYearViewer } from "@/lib/departments/hodYear";

// Lists on the HOD pages follow "Working as": a person who heads several departments (or the College Admin, who heads
// every one) and picked "HOD - Basic Science" sees only Basic Science's students there. The HOD pages send
// `workAs=HOD`; the routes then keep only the items this check accepts. It only ever NARROWS a list the login could
// already see - it never decides who may approve anything.

/** The query parameter the HOD pages add to a list request. */
export const WORK_AS_HOD_PARAM = "workAs";

export const isWorkingAsHod = (url: URL) => url.searchParams.get(WORK_AS_HOD_PARAM) === "HOD";

/**
 * A check for "is this student item in the department I am working as": the picked department (all departments headed
 * when none is picked), its sub-departments, and a branch it manages only for the years it manages.
 */
export async function workingAsHodFilter(db: Firestore, collegeId: string, uid: string): Promise<(t: { department?: string; year?: number | null; courseId?: string | null }) => boolean> {
  const scope = await getHodDepartmentScope(db, collegeId, uid); // activeOnly (the default): narrowed by "Working as"
  return hodYearViewer(db, collegeId, scope);
}
