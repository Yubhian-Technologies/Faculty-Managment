export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminStorage } from "@/lib/firebase/admin";
import { VisitorPassError } from "@/lib/visitorPasses/rules";
import { authenticate, collegeFor, failure, isId } from "@/lib/visitorPasses/http";
import { canView, isDesk, passesCol } from "@/lib/visitorPasses/server";
import type { VisitorPass } from "@/types/visitorPass";

// The visitor's photo: POST (the gate, or the applicant when applying - multipart `file`, JPEG / PNG / WebP <= 3 MB) and GET
// (whoever may open the pass). Kept private in Storage visitor-photos/{college}/{passId} - never a public URL.
type Params = { params: Promise<{ id: string }> };
const notFound = () => new VisitorPassError("Visitor pass not found. It may have been deleted.", 404, "NOT_FOUND");

export async function POST(request: Request, { params }: Params) {
  try {
    const { db, actor } = await authenticate();
    const { id } = await params;
    if (!isId(id)) throw notFound();
    const ref = passesCol(db, collegeFor(actor, new URL(request.url).searchParams.get("c"))).doc(id);
    const pass = (await ref.get()).data() as VisitorPass | undefined;
    if (!pass) throw notFound();
    // The gate (a pass in use), or the staff member who applied (pending / issued, before the visitor leaves).
    const desk = isDesk(actor);
    if (!desk && pass.applicant.uid !== actor.uid) throw new VisitorPassError("Only the Visitor Pass Admin or the staff member who applied adds the visitor's photo.", 403, "FORBIDDEN");
    const usable = desk ? pass.status === "APPROVED" : pass.status === "PENDING" || pass.status === "APPROVED";
    if (!usable || pass.movement === "EXITED") throw new VisitorPassError("A photo can be added only while the pass is in use.", 409, "CONFLICT");
    let file: File | null = null;
    try { file = (await request.formData()).get("file") as File | null; } catch { /* below */ }
    if (!file || typeof file.arrayBuffer !== "function") throw new VisitorPassError("Add the visitor's photo.");
    const buf = Buffer.from(await file.arrayBuffer());
    if (buf.length > 3 * 1024 * 1024) throw new VisitorPassError("The photo must be 3 MB or smaller.");
    const kind = buf[0] === 0xff && buf[1] === 0xd8 ? "image/jpeg" : buf[0] === 0x89 && buf[1] === 0x50 ? "image/png" : buf.slice(8, 12).toString() === "WEBP" ? "image/webp" : null;
    if (!kind) throw new VisitorPassError("The photo must be a JPEG, PNG or WebP image.");
    const path = `visitor-photos/${actor.collegeId}/${id}`;
    await getAdminStorage().bucket().file(path).save(buf, { metadata: { contentType: kind, cacheControl: "private, max-age=0" }, resumable: false });
    await ref.update({ "visitor.photoPath": path, updatedAt: new Date().toISOString() });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failure(err, "college/visitor-passes/[id]/photo POST");
  }
}

export async function GET(request: Request, { params }: Params) {
  try {
    const { db, actor } = await authenticate();
    const { id } = await params;
    if (!isId(id)) throw notFound();
    const pass = (await passesCol(db, collegeFor(actor, new URL(request.url).searchParams.get("c"))).doc(id).get()).data() as VisitorPass | undefined;
    if (!pass?.visitor.photoPath || !(await canView(db, actor, pass)).ok) throw notFound();
    const file = getAdminStorage().bucket().file(pass.visitor.photoPath);
    const [buf] = await file.download();
    const [meta] = await file.getMetadata();
    return new NextResponse(new Uint8Array(buf), { headers: { "Content-Type": String(meta.contentType ?? "image/jpeg"), "Cache-Control": "private, max-age=300" } });
  } catch (err) {
    return failure(err, "college/visitor-passes/[id]/photo GET");
  }
}
