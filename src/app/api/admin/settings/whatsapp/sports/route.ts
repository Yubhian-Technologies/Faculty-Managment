export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { treeexConfigured } from "@/lib/whatsapp/treeex";
import { failSportsApi } from "@/lib/sports/server";
import { DEFAULT_SPORTS_WHATSAPP_TEMPLATE } from "@/lib/sports/reminders";
import { loadSportsWhatsappConfig, SPORTS_WHATSAPP_DOC } from "@/lib/sports/remindersServer";

const ALLOWED_SPORTS_VARS = new Set([
  "studentName",
  "regdNo",
  "gameName",
  "sessionName",
  "startTime",
  "endTime",
  "collegeName",
  "date",
]);

export async function GET() {
  try {
    await requireSuperAdmin();
    const db = getAdminDb();
    const config = await loadSportsWhatsappConfig(db);
    return NextResponse.json({
      config,
      availableVariables: Array.from(ALLOWED_SPORTS_VARS),
      configured: treeexConfigured(),
    });
  } catch (err) {
    return failSportsApi(err, "admin/settings/whatsapp/sports GET");
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireSuperAdmin();
    const body = (await readJsonBody(request)) as {
      enabled?: boolean;
      template?: string;
      templateId?: string;
      channelId?: string;
      languageCode?: string;
      variables?: string[];
    };

    const template = String(body.template ?? DEFAULT_SPORTS_WHATSAPP_TEMPLATE.template).trim();
    if (!/^[a-z0-9_]{1,512}$/.test(template)) {
      return NextResponse.json(
        { error: "Template name must contain lowercase letters, numbers, or underscores only." },
        { status: 400 }
      );
    }

    const variables = Array.isArray(body.variables)
      ? body.variables.map(String)
      : DEFAULT_SPORTS_WHATSAPP_TEMPLATE.variables;
    const badVar = variables.find((v) => !ALLOWED_SPORTS_VARS.has(v));
    if (badVar) {
      return NextResponse.json({ error: `Unsupported template variable "${badVar}".` }, { status: 400 });
    }

    const db = getAdminDb();
    const nextConfig = {
      enabled: body.enabled !== false,
      template,
      ...(body.templateId ? { templateId: String(body.templateId).trim() } : {}),
      ...(body.channelId ? { channelId: String(body.channelId).trim() } : {}),
      languageCode: String(body.languageCode ?? "en").trim() || "en",
      variables,
      updatedAt: new Date(),
      updatedBy: session.uid,
    };

    await db.collection("systemSettings").doc(SPORTS_WHATSAPP_DOC).set(nextConfig);
    return NextResponse.json({ config: nextConfig });
  } catch (err) {
    return failSportsApi(err, "admin/settings/whatsapp/sports PUT");
  }
}

