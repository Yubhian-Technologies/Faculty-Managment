export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { theatreCol } from "@/lib/theatre/server";
import { THEATRE_READ_ROLES, theatreError } from "@/lib/theatre/http";

// ?showId= narrows to one show; otherwise the newest 300 orders.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...THEATRE_READ_ROLES);
    const showId = new URL(request.url).searchParams.get("showId");
    const col = theatreCol(getAdminDb(), session.collegeId, "theatreFoodOrders");
    const snap = await (showId ? col.where("showId", "==", showId) : col).orderBy("createdAtMs", "desc").limit(300).get();
    return NextResponse.json({ orders: snap.docs.map((d) => ({ ...d.data(), id: d.id })) });
  } catch (err) {
    return theatreError(err, "college/theatre/food-orders GET");
  }
}
