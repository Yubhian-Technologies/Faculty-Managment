export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { notifyStudentOfOrder, setFoodOrderStatus } from "@/lib/theatre/server";
import { THEATRE_WRITE_ROLES, theatreError } from "@/lib/theatre/http";
import type { FoodOrderStatus } from "@/types/theatre";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember(...THEATRE_WRITE_ROLES);
    const { id } = await params;
    const body = ((await readJsonBody(request)) ?? {}) as { status?: string };
    if (!["PREPARING", "DELIVERED", "CANCELLED"].includes(String(body.status))) {
      return NextResponse.json({ error: "Select a valid status." }, { status: 400 });
    }
    await setFoodOrderStatus(getAdminDb(), session.collegeId, id, body.status as FoodOrderStatus, { admin: true }, Date.now());
    await notifyStudentOfOrder(getAdminDb(), session.collegeId, id, body.status as FoodOrderStatus);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return theatreError(err, "college/theatre/food-orders/[id] PATCH");
  }
}
