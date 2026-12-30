export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { resolveNavVisibility } from "@/lib/navVisibilityDefaults";
import { getNavItemsForRole, groupNavItemsByModule } from "@/components/layout/navConfig";
import { PERMANENT_DELETION_KEY, PERMANENT_DELETION_ROLES } from "@/lib/deletion/visibility";
import type { NavVisibilitySettings, UserRole } from "@/types";

export async function GET(request: Request) {
  try {
    await requireSuperAdmin();

    const collegeId = new URL(request.url).searchParams.get("collegeId");
    if (!collegeId) {
      return NextResponse.json({ error: "Select a college." }, { status: 400 });
    }

    const db = getAdminDb();
    const snap = await db
      .collection("colleges").doc(collegeId)
      .collection("settings").doc("navVisibility")
      .get();

    const stored = snap.exists ? (snap.data() as NavVisibilitySettings) : undefined;
    const settings: NavVisibilitySettings = {
      ...resolveNavVisibility(stored),
      noDuesCertificate: stored?.noDuesCertificate === true,
      updatedAt: stored?.updatedAt,
      updatedByName: stored?.updatedByName,
    };

    return NextResponse.json({ settings });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && err.message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[admin/settings/nav-visibility GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireSuperAdmin();

    const body = (await readJsonBody(request)) as {
      collegeId?: string;
      role?: UserRole;
      hiddenModules?: string[];
      hiddenItems?: string[];
      noDuesCertificate?: boolean;
    };
    const { collegeId, role, hiddenModules, hiddenItems, noDuesCertificate } = body;
    // Configured under the Faculty role only; a save for any other role leaves it as it is.
    const noDues = role === "PANEL_MEMBER" && typeof noDuesCertificate === "boolean" ? { noDuesCertificate } : {};
    if (!collegeId || !role || !Array.isArray(hiddenModules) || !Array.isArray(hiddenItems)) {
      return NextResponse.json(
        { error: "collegeId, role, hiddenModules[], and hiddenItems[] are required" },
        { status: 400 }
      );
    }

    // Keep only module names the role has today. A name from before a module was renamed (e.g. "Students &
    // Attendance" -> "Students") still hides the renamed module (migrateHiddenModules), so if it stayed in the
    // list, unticking the module would not stick: it came back ticked on the next load.
    const currentModules = new Set(groupNavItemsByModule(getNavItemsForRole(role)).map((g) => g.name));
    const keptModules = hiddenModules.map(String).filter((m) => currentModules.has(m));
    // Same for items: only pages the role has in its menu today (an old entry for a page that became a tab, like
    // /hod/supporting-staff, could never be unticked and kept blocking that page).
    const currentItems = new Set(getNavItemsForRole(role).map((i) => i.href));
    if (PERMANENT_DELETION_ROLES.includes(role)) currentItems.add(PERMANENT_DELETION_KEY); // a feature, not a page
    const keptItems = hiddenItems.map(String).filter((h) => currentItems.has(h));

    const db = getAdminDb();
    const now = new Date();
    const updatedByName = session.email || "Super Admin";

    const docRef = db.collection("colleges").doc(collegeId).collection("settings").doc("navVisibility");
    await docRef.set(
      {
        hiddenModules: { [role]: keptModules },
        hiddenItems: { [role]: keptItems },
        ...noDues,
        updatedAt: now,
        updatedByName,
      },
      { merge: true }
    );

    await db.collection("auditLogs").add({
      action: "NAV_VISIBILITY_UPDATED",
      performedBy: session.uid,
      performedByName: updatedByName,
      details: { collegeId, role, hiddenModules: keptModules, hiddenItems: keptItems, ...noDues },
      timestamp: now,
    });

    return NextResponse.json({ success: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && err.message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[admin/settings/nav-visibility PUT]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
