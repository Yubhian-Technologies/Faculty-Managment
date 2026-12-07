export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { cleanFoodItemInput } from "@/lib/theatre/rules";
import { theatreCol } from "@/lib/theatre/server";
import { THEATRE_READ_ROLES, THEATRE_WRITE_ROLES, theatreError } from "@/lib/theatre/http";

export async function GET() {
  try {
    const session = await requireCollegeMember(...THEATRE_READ_ROLES);
    const snap = await theatreCol(getAdminDb(), session.collegeId, "theatreFoodItems").orderBy("name").limit(300).get();
    return NextResponse.json({ items: snap.docs.map((d) => ({ ...d.data(), id: d.id })) });
  } catch (err) {
    return theatreError(err, "college/theatre/food GET");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...THEATRE_WRITE_ROLES);
    const parsed = cleanFoodItemInput(((await readJsonBody(request)) ?? {}) as Record<string, unknown>);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const ref = await theatreCol(getAdminDb(), session.collegeId, "theatreFoodItems").add(parsed.value);
    return NextResponse.json({ id: ref.id }, { status: 201 });
  } catch (err) {
    return theatreError(err, "college/theatre/food POST");
  }
}
