export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireSuperAdmin } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { treeexConfigured } from "@/lib/whatsapp/treeex";
import { cleanTemplates, VARIABLE_KEYS } from "@/lib/whatsapp/rules";
import { loadTemplates, templatesRef } from "@/lib/whatsapp/server";

// Super Admin > Settings > WhatsApp Templates (all colleges, one Treeex account): for each automatic message, the
// APPROVED template's name, language and the order of its variables. Every change is kept in
// systemSettings/whatsapp/history (before / after). GET -> { templates, variables (choices), configured }.

function fail(err: unknown, tag: string) {
  const bad = badBodyResponse(err);
  if (bad) return bad;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(`[${tag}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

export async function GET() {
  try {
    await requireSuperAdmin();
    return NextResponse.json({ templates: await loadTemplates(getAdminDb()), variables: VARIABLE_KEYS, configured: treeexConfigured() });
  } catch (err) {
    return fail(err, "admin/settings/whatsapp GET");
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireSuperAdmin();
    const body = (await readJsonBody(request)) as { templates?: unknown };
    const r = cleanTemplates(body.templates);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
    const db = getAdminDb();
    const before = await loadTemplates(db);
    const actor = ((await db.collection("systemUsers").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
    const now = new Date();
    const ref = templatesRef(db);
    const batch = db.batch();
    batch.set(ref, { templates: r.value, updatedAt: now, updatedBy: session.uid, updatedByName: actor });
    batch.set(ref.collection("history").doc(), { at: now, byUid: session.uid, byName: actor, before, after: r.value });
    await batch.commit();
    return NextResponse.json({ templates: r.value });
  } catch (err) {
    return fail(err, "admin/settings/whatsapp PUT");
  }
}
