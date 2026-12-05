export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { treeexConfigured } from "@/lib/whatsapp/treeex";
import { cleanTemplates, VARIABLE_KEYS } from "@/lib/whatsapp/rules";
import { loadTemplates } from "@/lib/whatsapp/server";

// Super Admin > Settings > WhatsApp Templates, college by college (like HOD WhatsApp Notifications): each college's
// own approved template per automatic message - name, Template ID, Channel ID, language, header / text / footer, value
// order. A message a college has not set uses the group default (systemSettings/whatsapp).
// GET -> { colleges: [{ id, name, templates }], group, variables, configured }

export async function GET() {
  try {
    await requireSuperAdmin();
    const db = getAdminDb();
    const [cols, group] = await Promise.all([db.collection("colleges").select("name").get(), loadTemplates(db)]);
    const own = await db.getAll(...cols.docs.map((c) => c.ref.collection("settings").doc("whatsappTemplates")));
    const colleges = cols.docs.map((c, i) => {
      const r = cleanTemplates(own[i].data()?.templates);
      return { id: c.id, name: String(c.get("name") ?? c.id), templates: r.ok ? r.value : {}, updatedByName: own[i].get("updatedByName") ?? null, updatedAt: own[i].get("updatedAt")?.toDate?.()?.toISOString?.() ?? null };
    }).sort((a, b) => a.name.localeCompare(b.name));
    return NextResponse.json({ colleges, group, variables: VARIABLE_KEYS, configured: treeexConfigured() });
  } catch (err) {
    if (err instanceof Error && err.message === "UNAUTHORIZED") return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    console.error("[admin/settings/whatsapp/colleges GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
