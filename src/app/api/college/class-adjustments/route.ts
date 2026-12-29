export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { createAdjustment, departmentFaculty, inchargeFaculty, listForDepartments, listForSections, listMine, type CreateInput } from "@/lib/classAdjustments/server";
import { assertCanArrangeFor } from "@/lib/classAdjustments/bulk";
import { callerOf, errorResponse } from "@/lib/classAdjustments/routeHelpers";

// "Adjust / Swap a Class" (lib/classAdjustments/server.ts).
// GET  -> { myFacultyId, mine, mineNext, isHod, department, departmentNext, departmentFaculty }
// GET ?list=mine|department&before=<next> -> { rows, next } (older records of one list)
// POST { kind, date, slotId, toFacultyId, toAssignmentId, swapSlotId?, swapAssignmentId?, swapDate?, reason?, forFacultyId? }
//   swapDate: a swap only - the day of the period taken in return when it is not `date` (each day is checked on its own).
//   A faculty member asks for their own period (PENDING until the colleague accepts). An HOD (or the section's class
//   in-charge, for their class's periods) may arrange it for a faculty member (`forFacultyId`) - in force at once.

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD");
    const db = getAdminDb();
    const caller = await callerOf(db, session);
    const params = new URL(request.url).searchParams;
    const before = params.get("before") ?? "";
    if (before) {
      const page = params.get("list") === "department"
        ? await listForDepartments(db, session.collegeId, caller.hodDepartments, before)
        : await listMine(db, session.collegeId, caller.facultyId, before);
      return NextResponse.json(page);
    }
    const isHod = caller.hodDepartments.length > 0;
    const isIncharge = caller.inchargeSectionIds.length > 0;
    const [minePage, deptPage, classRows, deptFaculty, classFaculty] = await Promise.all([
      listMine(db, session.collegeId, caller.facultyId),
      listForDepartments(db, session.collegeId, caller.hodDepartments),
      isIncharge ? listForSections(db, session.collegeId, caller.inchargeSectionIds) : Promise.resolve([]),
      isHod ? departmentFaculty(db, session.collegeId, caller.hodDepartments) : Promise.resolve([]),
      isIncharge ? inchargeFaculty(db, session.collegeId, caller.inchargeSectionIds) : Promise.resolve([]),
    ]);
    const seen = new Set<string>();
    const department = [...deptPage.rows, ...classRows].filter((r) => !seen.has(r.id) && !!seen.add(r.id)).sort((x, y) => y.date.localeCompare(x.date));
    const known = new Set(deptFaculty.map((f) => f.id));
    const faculty = [...deptFaculty, ...classFaculty.filter((f) => !known.has(f.id))];
    // canArrange: an HOD, or a class in-charge (their class's periods only).
    return NextResponse.json({ myFacultyId: caller.facultyId, mine: minePage.rows, mineNext: minePage.next, isHod, isIncharge, canArrange: isHod || isIncharge, department, departmentNext: deptPage.next, departmentFaculty: faculty });
  } catch (err) {
    return errorResponse(err, "class-adjustments GET");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD");
    const body = (await readJsonBody(request)) as Partial<CreateInput> & { forFacultyId?: unknown };
    const db = getAdminDb();
    const caller = await callerOf(db, session);
    const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    const forOther = str(body.forFacultyId) && str(body.forFacultyId) !== caller.facultyId ? str(body.forFacultyId) : "";
    if (forOther) await assertCanArrangeFor(db, session.collegeId, caller, forOther);
    const result = await createAdjustment(db, session.collegeId,
      { uid: caller.uid, name: caller.name, asHod: !!forOther, hodDepartments: caller.hodDepartments, inchargeSectionIds: caller.inchargeSectionIds },
      {
        kind: body.kind === "SWAP" ? "SWAP" : body.kind === "ADJUST" ? "ADJUST" : (undefined as never),
        date: str(body.date), requesterFacultyId: forOther || caller.facultyId,
        slotId: str(body.slotId), toFacultyId: str(body.toFacultyId), toAssignmentId: str(body.toAssignmentId),
        swapSlotId: str(body.swapSlotId) || undefined, swapAssignmentId: str(body.swapAssignmentId) || undefined, swapDate: str(body.swapDate) || undefined,
        reason: str(body.reason),
      });
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return errorResponse(err, "class-adjustments POST");
  }
}
