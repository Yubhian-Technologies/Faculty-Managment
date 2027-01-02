export const dynamic = "force-dynamic";

import { hiddenKeysFor } from "@/lib/students/visibilityServer";
import { compareRollNumbers } from "@/lib/students/listOrder";
import { NextResponse } from "next/server";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { HostelRefused, blockGenderOf } from "@/lib/hostel/rules";
import { listAllotments } from "@/lib/hostel/server";

// Hostel students of one college of this location who have no bed yet. ?collegeId= (required), ?gender=BOYS|GIRLS, ?q= (name or Regd. No).
export async function GET(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    const q = new URL(request.url).searchParams;
    const collegeId = q.get("collegeId") ?? "";
    const college = collegeId ? await db.collection("colleges").doc(collegeId).get() : null;
    if (!college?.exists || (college.data() as { locationId?: string }).locationId !== locationId) throw new HostelRefused("BAD_COLLEGE", "Select a college of this location.", 400);
    const gender = q.get("gender");
    const text = (q.get("q") ?? "").trim().toLowerCase();
    const [snap, have] = await Promise.all([
      db.collection("colleges").doc(collegeId).collection("students").where("hosteller", "==", true).get(),
      listAllotments(db, locationId, { collegeId }),
    ]);
    const allotted = new Set(have.map((a) => a.studentId));
    const students = snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as { name?: string; rollNumber?: string; gender?: string; course?: string; year?: number; department?: string; status?: string }) }))
      .filter((s) => !allotted.has(s.id) && !["DISCONTINUED", "GRADUATED"].includes(String(s.status ?? "").toUpperCase()))
      .filter((s) => !gender || blockGenderOf(s.gender) === gender)
      .filter((s) => !text || `${s.name ?? ""} ${s.rollNumber ?? ""}`.toLowerCase().includes(text))
      .sort((a, b) => compareRollNumbers(a.rollNumber, b.rollNumber))
      .slice(0, 300)
      .map((s) => ({ id: s.id, name: s.name ?? "", regdNo: s.rollNumber ?? "", gender: s.gender ?? "", course: s.course ?? "", year: s.year ?? null, department: s.department ?? "" }));
    // Student Data Visibility: Gender can be hidden from the Hostel column.
    const hidden = await hiddenKeysFor(db, collegeId, actor.role);
    return NextResponse.json({ students: hidden?.has("gender") ? students.map((s) => ({ ...s, gender: "" })) : students, collegeId });
  } catch (err) { return hostelError(err, "hostel/students GET"); }
}
