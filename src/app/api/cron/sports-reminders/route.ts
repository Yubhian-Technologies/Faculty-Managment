export const dynamic = "force-dynamic";
export const maxDuration = 120;

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { treeexConfigured } from "@/lib/whatsapp/treeex";
import { sweepSportsSessionReminders } from "@/lib/sports/remindersServer";

function isAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const auth = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  if (auth.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= auth.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json(
      { error: "You do not have access, or your session has expired. Sign in again to continue." },
      { status: 401 }
    );
  }
  try {
    const dryRun = new URL(request.url).searchParams.get("dryRun") === "1";
    if (!dryRun && !treeexConfigured()) {
      return NextResponse.json({ skipped: "TREEEX_API_KEY not set" });
    }
    const db = getAdminDb();
    const summary = await sweepSportsSessionReminders(db, { dryRun });
    return NextResponse.json({ dryRun, ...summary });
  } catch (err) {
    console.error("[cron/sports-reminders POST]", err);
    return NextResponse.json(
      { error: "Unable to complete sports reminder sweep." },
      { status: 500 }
    );
  }
}

