export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { clientIp, rateLimit } from "@/lib/security/rateLimit";
import { readVerification } from "@/lib/studentProfile/verify";

// The QR on a Student Profile: whoever holds it sees that the profile came from the college - the student's name,
// Regd. No, course / branch / year, CGPA as printed, the date and who downloaded it. Nothing else.
export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  try {
    const limited = rateLimit(`profile-verify:${clientIp(request)}`, 60, 600_000);
    if (!limited.ok) return NextResponse.json({ error: "Too many requests. Try again in a few minutes." }, { status: 429 });
    const v = await readVerification(getAdminDb(), (await params).code);
    if (!v) return NextResponse.json({ valid: false }, { status: 404 });
    return NextResponse.json({ valid: true, profile: v }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[public/student-profile-verify GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
