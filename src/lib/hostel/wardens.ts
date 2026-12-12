import type { Firestore } from "firebase-admin/firestore";
import { createFirebaseUser } from "@/lib/firebase/authRest";
import { HostelRefused } from "./rules";
import { hostelCol, listBlocks, setBlockWardens } from "./server";

export interface WardenRow { uid: string; name: string; email: string; mobile: string; isActive: boolean; blockIds: string[] }

export async function listWardens(db: Firestore, locationId: string): Promise<WardenRow[]> {
  const [users, blocks] = await Promise.all([hostelCol(db, locationId, "locationUsers").where("role", "==", "WARDEN").get(), listBlocks(db, locationId)]);
  return users.docs.map((d) => {
    const u = d.data() as { name?: string; email?: string; mobile?: string; isActive?: boolean };
    return { uid: d.id, name: u.name ?? "", email: u.email ?? "", mobile: u.mobile ?? "", isActive: u.isActive !== false, blockIds: blocks.filter((b) => b.wardenUids.includes(d.id)).map((b) => b.id) };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

/** A Warden's login: same records as every location login (locations/{id}/locationUsers + systemUsers) with the role fixed to WARDEN. */
export async function createWarden(db: Firestore, locationId: string, input: { name: string; mobile: string; email: string; password: string }, now: Date): Promise<string> {
  const name = input.name.trim(), mobile = input.mobile.trim(), email = input.email.trim().toLowerCase();
  if (!name) throw new HostelRefused("BAD_INPUT", "Enter the warden's name.", 400);
  if (!/^[6-9]\d{9}$/.test(mobile)) throw new HostelRefused("BAD_INPUT", "Enter a valid 10-digit mobile number.", 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HostelRefused("BAD_INPUT", "Enter a valid email. It is the sign-in for this account.", 400);
  if (input.password.length < 6) throw new HostelRefused("BAD_INPUT", "The password must have at least 6 characters.", 400);
  const uid = await createFirebaseUser(email, input.password, name);
  await hostelCol(db, locationId, "locationUsers").doc(uid).set({
    uid, locationId, name, email, mobile, role: "WARDEN", department: "", locationDeptId: "", allLocationDepts: false, locationDeptIds: [],
    isActive: true, createdAt: now, updatedAt: now,
  });
  await db.collection("systemUsers").doc(uid).set({ uid, role: "WARDEN", locationId, collegeId: "", email, name, mobile });
  return uid;
}

/** Replace the set of blocks a Warden looks after: add them to the chosen blocks and remove them from the rest. */
export async function setWardenBlocks(db: Firestore, locationId: string, wardenUid: string, blockIds: string[], now: number): Promise<void> {
  const blocks = await listBlocks(db, locationId);
  for (const b of blocks) {
    const has = b.wardenUids.includes(wardenUid), want = blockIds.includes(b.id);
    if (has === want) continue;
    await setBlockWardens(db, locationId, b.id, want ? [...b.wardenUids, wardenUid] : b.wardenUids.filter((u) => u !== wardenUid), now);
  }
}
