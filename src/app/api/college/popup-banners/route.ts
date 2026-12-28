export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb, getAdminStorage } from "@/lib/firebase/admin";
import { istDateKey } from "@/lib/attendance/istTime";
import { isDateKey } from "@/lib/college/holidayCalendar";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { holidayDates, listBanners, popupBannersRef } from "@/lib/popupBanners/server";
import { POPUP_BANNER_IMAGE_TYPES, POPUP_BANNER_MAX_BYTES } from "@/lib/popupBanners/rules";
import type { PopupBannerAudience } from "@/types";

const UNAUTHORIZED = "You do not have access, or your session has expired. Sign in again to continue.";
const SERVER_ERROR = "Unable to complete the request. Try again; if it continues, contact the administrator.";

function failure(err: unknown, tag: string) {
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: UNAUTHORIZED }, { status: 401 });
  }
  console.error(tag, err);
  return NextResponse.json({ error: SERVER_ERROR }, { status: 500 });
}

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });

// The College Office's list, with the coming holidays a banner can be linked to.
export async function GET() {
  try {
    const session = await requireCollegeMember("COLLEGE_OFFICE", "PRINCIPAL", "SUPER_ADMIN");
    const db = getAdminDb();
    const today = istDateKey();
    const [banners, holidaySnap] = await Promise.all([
      listBanners(db, session.collegeId),
      db.collection("colleges").doc(session.collegeId).collection("holidays")
        .where("date", ">=", new Date(`${today}T00:00:00+05:30`)).orderBy("date", "asc").limit(60).get(),
    ]);
    const holidays = holidaySnap.docs.map((d) => ({ id: d.id, name: String(d.get("name") ?? ""), date: istDateKey(d.get("date").toDate()) }));
    const dates = await holidayDates(db, session.collegeId, banners.flatMap((b) => (b.holidayId ? [b.holidayId] : [])));
    return NextResponse.json({
      today,
      holidays,
      banners: banners.map((b) => ({ ...b, holidayDate: b.holidayId ? dates.get(b.holidayId) ?? null : null })),
    });
  } catch (err) {
    return failure(err, "[college/popup-banners GET]");
  }
}

// Multipart: file, title, audience, and either holidayId or fromDate + toDate.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("COLLEGE_OFFICE", "PRINCIPAL", "SUPER_ADMIN");
    const form = await request.formData().catch(() => null);
    if (!form) return bad("Choose a banner image.");

    const file = form.get("file");
    const text = (k: string) => String(form.get(k) ?? "").trim();
    const title = text("title");
    const audience = text("audience") as PopupBannerAudience;
    const holidayId = text("holidayId");
    let fromDate = text("fromDate");
    let toDate = text("toDate");

    if (!file || typeof file === "string") return bad("Choose a banner image.");
    const ext = POPUP_BANNER_IMAGE_TYPES[file.type];
    if (!ext) return bad("Choose a PNG, JPG or WEBP image.");
    if (file.size > POPUP_BANNER_MAX_BYTES) return bad("Choose an image of 3 MB or less.");
    if (!title || title.length > 100) return bad("Enter a title of up to 100 characters.");
    if (!["ALL", "STUDENTS", "STAFF"].includes(audience)) return bad("Select who sees the banner.");

    const db = getAdminDb();
    let holidayName: string | undefined;
    if (holidayId) {
      const holiday = holidayId.includes("/") ? null : await db.collection("colleges").doc(session.collegeId).collection("holidays").doc(holidayId).get();
      if (!holiday?.exists) return bad("Select a holiday from the list.");
      holidayName = String(holiday.get("name") ?? "");
      fromDate = toDate = istDateKey(holiday.get("date").toDate());
    }
    if (!isDateKey(fromDate) || !isDateKey(toDate)) return bad("Enter the From Date and To Date.");
    if (toDate < fromDate) return bad("To Date cannot be before From Date.");
    if (toDate < istDateKey()) return bad("These dates have already passed.");

    const path = `colleges/${session.collegeId}/popupBanners/${randomUUID()}.${ext}`;
    const token = randomUUID();
    const bucket = getAdminStorage().bucket();
    await bucket.file(path).save(Buffer.from(await file.arrayBuffer()), {
      metadata: { contentType: file.type, cacheControl: "public, max-age=604800", metadata: { firebaseStorageDownloadTokens: token } },
      resumable: false,
    });
    const imageUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;

    const doc = await popupBannersRef(db, session.collegeId).add({
      title, audience, imageUrl, path, fromDate, toDate, active: true,
      ...(holidayId ? { holidayId, holidayName } : {}),
      createdBy: session.uid,
      createdAt: new Date(),
    });
    await writeAuditLogSafe(db, session.collegeId, {
      action: "POPUP_BANNER_ADDED", performedBy: session.uid, targetId: doc.id,
      details: { title, audience, fromDate, toDate, holidayName },
    });
    return NextResponse.json({ id: doc.id }, { status: 201 });
  } catch (err) {
    return failure(err, "[college/popup-banners POST]");
  }
}
