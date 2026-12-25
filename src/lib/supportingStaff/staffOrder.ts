import type { Firestore } from "firebase-admin/firestore";

// Arrange Order on the Supporting Staff list: one document per college,
// colleges/{c}/settings/supportingStaffOrder = { departments: { [department or unit name]: staffId[] } }.
// Display order only. api/college/supporting-staff-order is the only writer.

export const MAX_STAFF_ORDER = 500;

export function staffOrderRef(db: Firestore, collegeId: string) {
  return db.collection("colleges").doc(collegeId).collection("settings").doc("supportingStaffOrder");
}

/** Stamps `orderRank` on the rows of an arranged department; a person the order doesn't name goes after those it does. */
export function stampStaffOrderRanks(
  rows: { id: string; department?: unknown; orderRank?: number }[],
  departments: Record<string, string[]> | undefined,
): void {
  if (!departments) return;
  for (const row of rows) {
    const order = departments[String(row.department ?? "")];
    if (!order?.length) continue;
    const i = order.indexOf(row.id);
    row.orderRank = i < 0 ? order.length : i;
  }
}
