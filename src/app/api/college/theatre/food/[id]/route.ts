export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { cleanFoodItemInput } from "@/lib/theatre/rules";
import { theatreCol } from "@/lib/theatre/server";
import { THEATRE_WRITE_ROLES, theatreError } from "@/lib/theatre/http";

type Ctx = { params: Promise<{ id: string }> };
const NOT_FOUND = "Item not found. It may have been deleted.";

export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember(...THEATRE_WRITE_ROLES);
    const { id } = await params;
    const parsed = cleanFoodItemInput(((await readJsonBody(request)) ?? {}) as Record<string, unknown>);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const ref = theatreCol(getAdminDb(), session.collegeId, "theatreFoodItems").doc(id);
    if (!(await ref.get()).exists) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
    await ref.update(parsed.value);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return theatreError(err, "college/theatre/food/[id] PATCH");
  }
}

// Orders keep their own copy of name + price, so removing an item changes nothing already ordered.
export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember(...THEATRE_WRITE_ROLES);
    const { id } = await params;
    const ref = theatreCol(getAdminDb(), session.collegeId, "theatreFoodItems").doc(id);
    if (!(await ref.get()).exists) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
    await ref.delete();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return theatreError(err, "college/theatre/food/[id] DELETE");
  }
}
