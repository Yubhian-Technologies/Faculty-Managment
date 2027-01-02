import type { Firestore } from "firebase-admin/firestore";
import { allOfficeUnits } from "@/lib/attendance/officeUnits";
import { APPROVER_SEAT_ROLES, splitRule, type LeavePostRouting } from "@/lib/leave/postRouting";
import type { RoleSeat } from "@/types/roleSeats";

/** What the "By Post" rules can name in this college: its Principal / Vice Principal level posts and office units. */
export async function leavePostOptions(db: Firestore, collegeId: string): Promise<{ posts: { key: string; title: string; holderName: string }[]; units: string[] }> {
  const college = db.collection("colleges").doc(collegeId);
  const [seats, units] = await Promise.all([
    college.collection("roleSeats").where("role", "in", APPROVER_SEAT_ROLES).get(),
    college.collection("settings").doc("officeUnits").get(),
  ]);
  const posts = seats.docs
    .map((d) => ({ ...(d.data() as RoleSeat), id: d.id }))
    .filter((s) => s.isActive !== false)
    .map((s) => ({ key: `seat:${s.id}`, title: s.label, holderName: s.holderUid ? s.holderName : "" }))
    .sort((a, b) => a.title.localeCompare(b.title));
  return { posts, units: allOfficeUnits((units.data() as { units?: string[] } | undefined)?.units ?? []) };
}

/** An error when a rule names a post this college does not have. */
export async function unknownPostSeat(db: Firestore, collegeId: string, routing: LeavePostRouting): Promise<string | null> {
  const keys = new Set((await leavePostOptions(db, collegeId)).posts.map((p) => p.key));
  const named = [...Object.keys(routing), ...Object.values(routing).flatMap((r) => Object.values(splitRule(r)))].filter((k): k is string => !!k?.startsWith("seat:"));
  return named.every((k) => keys.has(k)) ? null : "A selected post no longer exists. Reload the page and try again.";
}
