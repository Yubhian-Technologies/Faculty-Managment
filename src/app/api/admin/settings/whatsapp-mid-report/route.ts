export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { treeexConfigured } from "@/lib/whatsapp/treeex";
import { midReportConfigRef, midReportIsOn, readMidReportConfig, VIT_APPROVED_TEMPLATE, VWU_APPROVED_TEMPLATE } from "@/lib/whatsapp/midReportConfig";

// Super Admin > Settings > HOD WhatsApp Notifications: every college with its setup (on / off, template, channel,
// message text), whether the server has the Treeex key, and the approved VWU template ("Use Approved VWU Template").
export async function GET() {
  try {
    await requireSuperAdmin();
    const db = getAdminDb();
    const colleges = (await db.collection("colleges").select("name", "code", "shortName").get()).docs;
    const configs = await db.getAll(...colleges.map((c) => midReportConfigRef(db, c.id)));
    const rows = colleges.map((c, i) => {
      const config = readMidReportConfig(configs[i].data());
      return { collegeId: c.id, name: String(c.get("name") ?? ""), code: String(c.get("code") ?? c.get("shortName") ?? ""), config, on: midReportIsOn(config) };
    }).sort((a, b) => a.name.localeCompare(b.name));
    return NextResponse.json({ colleges: rows, configured: treeexConfigured(), defaults: VWU_APPROVED_TEMPLATE, vitDefaults: VIT_APPROVED_TEMPLATE });
  } catch (err) {
    if (err instanceof Error && err.message === "UNAUTHORIZED") return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    console.error("[admin/settings/whatsapp-mid-report GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
