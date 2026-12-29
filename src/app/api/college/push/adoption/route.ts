export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope, facultyManageableDepartmentNames } from "@/lib/departments/scope";
import { whereIn, type QueryLike } from "@/lib/firestore/inQuery";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { PUSH_DEVICES, type PushDevicesDoc } from "@/lib/push/send";
import { summarizeAdoption, type AdoptionPerson, type AdoptionSummary } from "@/lib/push/adoption";

// "Alerts On" card (HOD and Principal / VP dashboards): how many of their faculty get alerts on a device, and who
// has not set it up (lib/push/adoption.ts). An HOD sees their departments' faculty (same scope as Staff Profiles),
// the Principal / VP the whole college. Reads: the faculty list + one pushDevices doc per login, kept 10 minutes
// per college and scope on each server instance.

const CACHE_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; value: AdoptionSummary }>();

export async function GET() {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);

    let names: string[] | null = null;
    if (session.role === "HOD") {
      names = facultyManageableDepartmentNames(await getHodDepartmentScope(db, session.collegeId, session.uid, { activeOnly: true }));
      if (names.length === 0) return NextResponse.json({ total: 0, on: 0, app: 0, noLogin: 0, notOn: [] } satisfies AdoptionSummary);
    }
    const key = `${session.collegeId}|${names ? [...names].sort().join(",") : "*"}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return NextResponse.json(hit.value);

    let query: QueryLike = college.collection("facultyMembers");
    if (names) query = whereIn(query, "department", names);
    const snap = await query.get();
    const people: AdoptionPerson[] = snap.docs
      .map((d) => ({ d, f: d.data() as { status?: string; userUid?: string; department?: string; legalName?: string; honorific?: string } }))
      .filter(({ f }) => !f.status || f.status === "ACTIVE")
      .map(({ d, f }) => ({ facultyId: d.id, name: facultyDisplayName(f), department: f.department ?? "", uid: f.userUid || undefined }));

    const uids = [...new Set(people.map((p) => p.uid).filter((u): u is string => !!u))];
    const devicesOf = new Map<string, PushDevicesDoc | undefined>();
    for (let i = 0; i < uids.length; i += 200) {
      const docs = await db.getAll(...uids.slice(i, i + 200).map((u) => db.collection(PUSH_DEVICES).doc(u)));
      for (const d of docs) devicesOf.set(d.id, d.exists ? (d.data() as PushDevicesDoc) : undefined);
    }
    const value = summarizeAdoption(people, devicesOf);
    cache.set(key, { at: Date.now(), value });
    return NextResponse.json(value);
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/push/adoption GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
