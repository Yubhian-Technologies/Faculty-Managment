export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { theatreCol } from "@/lib/theatre/server";
import { loadOwnTheatreStudent, theatreError } from "@/lib/theatre/http";
import type { TheatreFoodItem } from "@/types/theatre";

export async function GET() {
  try {
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();
    const own = await loadOwnTheatreStudent(db, session.collegeId, session.uid);
    if (!own.ok) return own.response;
    const snap = await theatreCol(db, session.collegeId, "theatreFoodItems").where("available", "==", true).get();
    const items = snap.docs.map((d) => ({ ...(d.data() as TheatreFoodItem), id: d.id })).sort((a, b) => a.name.localeCompare(b.name));
    return NextResponse.json({ items });
  } catch (err) {
    return theatreError(err, "college/student/me/theatre-food GET");
  }
}
