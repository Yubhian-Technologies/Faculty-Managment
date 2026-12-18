export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { verifySession } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { resolveNavVisibility } from "@/lib/navVisibilityDefaults";
import { findOwnStudent } from "@/lib/students/ownContext";
import { examFeeEnabled } from "@/lib/examFees/enabled";
import { loadMidReportConfig, midReportIsOn } from "@/lib/whatsapp/midReportConfig";
import type { NavVisibilitySettings } from "@/types";

// Any logged-in college-scoped user reads the college's hidden modules/items,
// keyed by role, and the client applies the ones for every role the login holds
// (primary role + seats such as Principal/HOD) - used by Sidebar/MobileDrawer/
// BottomNav to filter nav client-side. Not sensitive: it only says which nav
// entries are switched off.
//
// Defaults (see navVisibilityDefaults.ts) are applied here so what the Super
// Admin sees ticked in Settings is exactly what is enforced, even for a college
// that has never saved anything.
export async function GET() {
  const empty = { hiddenModules: {}, hiddenItems: {} };
  try {
    const session = await verifySession();
    if (!session || !session.collegeId) {
      return NextResponse.json(empty, { headers: { "Cache-Control": "no-store" } });
    }

    const db = getAdminDb();
    const snap = await db
      .collection("colleges").doc(session.collegeId)
      .collection("settings").doc("navVisibility")
      .get();

    const { hiddenModules, hiddenItems } = resolveNavVisibility(
      snap.exists ? (snap.data() as NavVisibilitySettings) : undefined
    );
    // HOD > WhatsApp Notifications exists only where the Super Admin switched it on (midReportConfig.ts) - hidden
    // (menu and page) everywhere else; its API refuses there too.
    if (!midReportIsOn(await loadMidReportConfig(db, session.collegeId).catch(() => ({ enabled: false } as never)))) {
      hiddenItems.HOD = [...new Set([...(hiddenItems.HOD ?? []), "/hod/whatsapp"])];
    }
    // Exam fees exist only where the Super Admin switched them on (lib/examFees); the APIs refuse elsewhere.
    if (!(await examFeeEnabled(db, session.collegeId).catch(() => false))) {
      hiddenItems.EXAM_CELL = [...new Set([...(hiddenItems.EXAM_CELL ?? []), "/exam-cell/exam-fees"])];
      hiddenItems.STUDENT = [...new Set([...(hiddenItems.STUDENT ?? []), "/student/exam-fees"])];
    }
    // Student > CIE Marks is for 1st years only (student/me/cea refuses the others).
    if (session.role === "STUDENT") {
      const own = await findOwnStudent(db, session.collegeId, session.uid);
      if (own.ok && own.student.year !== 1) hiddenItems.STUDENT = [...new Set([...(hiddenItems.STUDENT ?? []), "/student/cea"])];
    }
    const noDuesCertificate = snap.data()?.noDuesCertificate === true;
    return NextResponse.json({ hiddenModules, hiddenItems, noDuesCertificate }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[college/settings/nav-visibility GET]", err);
    return NextResponse.json(empty);
  }
}
