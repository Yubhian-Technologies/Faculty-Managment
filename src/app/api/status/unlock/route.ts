export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { checkRateLimit, clientIp } from "@/lib/security/rateLimit";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { STATUS_COOKIE, STATUS_SESSION_SECONDS, issueStatusCookieValue, passcodeMatches } from "@/lib/status/statusAccess";

// Status page passcode check (public, no login). A 4-digit code has only 10,000 values, so guessing is
// capped twice: per address (in memory, per server instance) and for everyone together (a counter in
// systemStatus/lock, so spreading guesses over several instances does not help).
const IP_LIMIT = 5;
const WINDOW_MS = 15 * 60_000;
const GLOBAL_LIMIT = 15;

const LOCKED = { error: "Too many attempts. Try again later." };

export async function POST(request: Request) {
  try {
    const expected = process.env.STATUS_PASSCODE;
    if (!expected) return NextResponse.json({ error: "The status page is not configured." }, { status: 503 });

    const rl = checkRateLimit(`status-unlock:${clientIp(request)}`, IP_LIMIT, WINDOW_MS);
    if (!rl.allowed) return NextResponse.json(LOCKED, { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } });

    const body = (await readJsonBody(request)) as { passcode?: unknown };
    const given = typeof body?.passcode === "string" ? body.passcode.trim().slice(0, 32) : "";

    const ref = getAdminDb().collection("systemStatus").doc("lock");
    const now = Date.now();
    const lockedOut = await getAdminDb().runTransaction(async (tx) => {
      const d = (await tx.get(ref)).data() as { fails?: number; since?: number } | undefined;
      const fresh = d?.since && now - d.since < WINDOW_MS;
      const fails = fresh ? (d?.fails ?? 0) : 0;
      if (fails >= GLOBAL_LIMIT) return true;
      if (passcodeMatches(given, expected)) return false;
      tx.set(ref, { fails: fails + 1, since: fresh ? d!.since : now });
      return false;
    });
    if (lockedOut) return NextResponse.json(LOCKED, { status: 429, headers: { "Retry-After": String(Math.ceil(WINDOW_MS / 1000)) } });

    if (!passcodeMatches(given, expected)) return NextResponse.json({ error: "Incorrect passcode." }, { status: 401 });

    const res = NextResponse.json({ ok: true });
    res.cookies.set(STATUS_COOKIE, await issueStatusCookieValue(), {
      httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", path: "/", maxAge: STATUS_SESSION_SECONDS,
    });
    return res;
  } catch (err) {
    const bad = badBodyResponse(err);
    if (bad) return bad;
    console.error("[status-unlock]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
