export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { verifySession } from "@/lib/auth/verifySession";
import { ownStorageObjectPath } from "@/lib/storage/ownStorageUrl";

// Firebase Storage has no CORS policy for this app's origin, so html2canvas
// (used by src/lib/pdf/htmlToPdf.ts to render the resume to a real PDF) can't
// read profile-photo pixel data cross-origin even though the underlying HTTP
// fetch succeeds - the browser just blocks JS from using the response. This
// route re-fetches the image server-side (not subject to browser CORS) so the
// client can inline it as a data: URI before capture.
//
// The answer comes from this app's own origin, so it must never render as a
// page: only our own bucket, only images, and always as a download (an SVG
// opened directly would otherwise run its script; fetch() is unaffected).
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"]);

export async function GET(request: Request) {
  const session = await verifySession();
  if (!session) return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const target = searchParams.get("url");
  if (!target) return NextResponse.json({ error: "url is required" }, { status: 400 });

  if (ownStorageObjectPath(target) === null) {
    return NextResponse.json({ error: "URL not allowed" }, { status: 400 });
  }

  try {
    const upstream = await fetch(new URL(target).toString());
    if (!upstream.ok) return NextResponse.json({ error: "Fetch failed" }, { status: 502 });

    const type = (upstream.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!IMAGE_TYPES.has(type)) return NextResponse.json({ error: "Not an image" }, { status: 415 });

    const buffer = Buffer.from(await upstream.arrayBuffer());
    return new Response(buffer, {
      headers: {
        "Content-Type": type,
        "Content-Disposition": "attachment",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch (err) {
    console.error("[pdf/image-proxy GET]", err);
    return NextResponse.json({ error: "Fetch failed" }, { status: 502 });
  }
}
