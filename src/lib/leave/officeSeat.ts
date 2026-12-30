import type { Firestore } from "firebase-admin/firestore";
import { normalizeStoredRole } from "@/lib/roles/seatRoles";

// The Department Office seat is help with the department's office work, not headship. It never makes its holder an HOD
// for their OWN leave or permission: who it goes to and what they hand over follow their other roles. What they may do
// for the department is unchanged.

/** Holds "HOD" only through the Department Office seat (not the HOD seat, not an HOD or office login). */
export function isOfficeSeatOnly(profile: { role?: string; seatRoles?: string[] } | undefined): boolean {
  const seats = profile?.seatRoles ?? [];
  return seats.includes("DEPARTMENT_OFFICE") && !seats.includes("HOD") && normalizeStoredRole(profile?.role ?? "") !== "HOD";
}

/** The roles (and the single role) that decide where this person's own request goes. */
export async function ownRequestRoles(
  db: Firestore, collegeId: string, uid: string, heldRoles: readonly string[], role: string,
): Promise<{ heldRoles: readonly string[]; role: string }> {
  if (!heldRoles.includes("HOD") && role !== "HOD") return { heldRoles, role };
  const snap = await db.collection("colleges").doc(collegeId).collection("users").doc(uid).get();
  const profile = snap.data() as { role?: string; seatRoles?: string[] } | undefined;
  if (!isOfficeSeatOnly(profile)) return { heldRoles, role };
  return {
    heldRoles: heldRoles.filter((r) => r !== "HOD"),
    role: role === "HOD" ? normalizeStoredRole(profile?.role ?? "") : role,
  };
}
