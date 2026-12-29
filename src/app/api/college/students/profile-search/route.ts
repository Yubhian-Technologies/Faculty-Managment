export const dynamic = "force-dynamic";

import { compareStudentsBySectionThenRoll } from "@/lib/students/listOrder";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";

// Student Profiles search (T&P, Placement Department, Principal / VP): find a student by Regd. No (exact) or name
// (starts with), to download their profile. Returns only name, Regd. No, branch, year, section and photo.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("T_AND_P", "PLACEMENT_DEPT", "PRINCIPAL", "VICE_PRINCIPAL");
    const q = (new URL(request.url).searchParams.get("q") ?? "").trim();
    if (q.length < 3) return NextResponse.json({ students: [] });
    const col = getAdminDb().collection("colleges").doc(session.collegeId).collection("students");
    const upper = q.toUpperCase();
    const queries = [
      col.where("rollNumberUpper", "==", upper).limit(5).get(),
      col.where("name", ">=", upper).where("name", "<", `${upper}`).limit(20).get(),
    ];
    if (upper !== q) queries.push(col.where("name", ">=", q).where("name", "<", `${q}`).limit(20).get());
    const seen = new Map<string, Record<string, unknown>>();
    for (const snap of await Promise.all(queries)) for (const d of snap.docs) if (!seen.has(d.id)) seen.set(d.id, { id: d.id, ...d.data() });
    const students = [...seen.values()].slice(0, 25).map((s) => ({
      id: s.id as string, name: String(s.name ?? ""), rollNumber: String(s.rollNumber ?? ""), department: String(s.department ?? ""),
      year: (s.year as number | undefined) ?? null, section: String(s.section ?? ""), status: String(s.status ?? "REGULAR"), photoUrl: (s.profilePhotoUrl as string | undefined) ?? null,
    })).sort(compareStudentsBySectionThenRoll);
    return NextResponse.json({ students });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/students/profile-search GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
