export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { deleteHostelAcademicYear } from "@/lib/hostel/academicYears";

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["ADMINISTRATION", "SUPER_ADMIN"]);
    const { id } = await params;
    await deleteHostelAcademicYear(db, locationId, actor, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return hostelError(err, "hostel/academic-years/[id] DELETE");
  }
}
