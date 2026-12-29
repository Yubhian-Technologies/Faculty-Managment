export const dynamic = "force-dynamic";
export const maxDuration = 300;

import { NextResponse } from "next/server";
import { getAdminAuth, getAdminDb, getAdminStorage } from "@/lib/firebase/admin";
import { purgeDue } from "@/lib/deletion/purge";

// Daily (functions/src/index.ts deletedRecordsPurgeSweep, Bearer CRON_SECRET): erases records whose 30-day
// Permanent Deletion backup has ended (lib/deletion/purge.ts). A run cut short is finished by the next one.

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
  if (!isAuthorized(request)) return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  try {
    const bucket = getAdminStorage().bucket();
    return NextResponse.json(await purgeDue(getAdminDb(), await getAdminAuth(), bucket));
  } catch (err) {
    console.error("[cron/deleted-records-purge POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
