export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { verifySession } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { istDateKey } from "@/lib/attendance/istTime";
import { cachedBanners, holidayDates } from "@/lib/popupBanners/server";
import { isForRole, runsOn } from "@/lib/popupBanners/rules";

// The banners to pop up today for the signed-in person (every role of a college).
export async function GET() {
  try {
    const session = await verifySession();
    if (!session) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    if (!session.collegeId) return NextResponse.json({ banners: [] });

    const db = getAdminDb();
    const today = istDateKey();
    const mine = (await cachedBanners(db, session.collegeId)).filter((b) => b.active && isForRole(b.audience, session.role));
    const dates = await holidayDates(db, session.collegeId, mine.flatMap((b) => (b.holidayId ? [b.holidayId] : [])));
    const banners = mine
      .filter((b) => runsOn(b, today, b.holidayId ? dates.get(b.holidayId) : undefined))
      .map((b) => ({ id: b.id, title: b.title, imageUrl: b.imageUrl }));
    return NextResponse.json({ banners });
  } catch (err) {
    console.error("[college/popup-banners/active GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
