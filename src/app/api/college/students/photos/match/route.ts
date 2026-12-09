export const dynamic = "force-dynamic";
export const maxDuration = 60;

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { lookAlikeRolls, rollFromFileName, type PhotoMatch } from "@/lib/students/photoUpload";

// Upload photos, step 1 (College Office): which student each photo file is for, by its name (the Regd. No). A name
// that matches nobody is tried with a letter I / O read as 1 / 0 (a common typo); a Regd. No given by two files is
// used once. Writes nothing.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("COLLEGE_OFFICE");
    let names: string[] = [];
    try { const b = await request.json(); names = Array.isArray(b?.names) ? b.names.map(String).slice(0, 3000) : []; } catch { /* below */ }
    if (!names.length) return NextResponse.json({ error: "Select the photos to upload." }, { status: 400 });
    const snap = await getAdminDb().collection("colleges").doc(session.collegeId).collection("students")
      .select("rollNumber", "rollNumberUpper", "name", "department", "year", "section", "profilePhotoUrl").get();
    const byRoll = new Map<string, FirebaseFirestore.QueryDocumentSnapshot[]>();
    for (const d of snap.docs) {
      const r = String(d.get("rollNumberUpper") || d.get("rollNumber") || "").trim().toUpperCase();
      if (r) byRoll.set(r, [...(byRoll.get(r) ?? []), d]);
    }
    const inBatch = new Set(names.map(rollFromFileName));
    const seen = new Set<string>();
    const matches: PhotoMatch[] = names.map((name) => {
      const roll = rollFromFileName(name);
      let hits = byRoll.get(roll) ?? [];
      let correctedFrom: string | undefined;
      if (!hits.length) {
        const alt = lookAlikeRolls(roll).filter((r) => byRoll.get(r)?.length === 1 && !inBatch.has(r));
        if (alt.length === 1) { hits = byRoll.get(alt[0])!; correctedFrom = roll; }
      }
      const key = hits[0]?.id ?? roll;
      if (hits.length && seen.has(key)) return { name, roll, status: "REPEATED_FILE" };
      seen.add(key);
      if (!hits.length) return { name, roll, status: "NO_STUDENT" };
      if (hits.length > 1) return { name, roll, status: "SEVERAL_STUDENTS" };
      const s = hits[0];
      return {
        name, roll: correctedFrom ? String(s.get("rollNumberUpper") || s.get("rollNumber")) : roll, status: "MATCHED", studentId: s.id,
        studentName: String(s.get("name") ?? ""), branch: String(s.get("department") ?? ""), year: (s.get("year") as number | undefined) ?? null,
        section: String(s.get("section") ?? ""), hasPhoto: !!s.get("profilePhotoUrl"), ...(correctedFrom ? { correctedFrom } : {}),
      };
    });
    return NextResponse.json({ matches });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/students/photos/match POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
