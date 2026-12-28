export const dynamic = "force-dynamic";

import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb, getAdminStorage } from "@/lib/firebase/admin";
import { canViewMeeting } from "@/lib/meetings/access";
import {
  ACTION_FILE_MAX_BYTES, ACTION_FILE_TYPES_LABEL, actionFileFolder, cleanFileName, CONTENT_TYPE, detectActionFileKind, formatBytes,
} from "@/lib/meetings/files";
import { actorFrom, failure } from "@/lib/meetings/http";
import { actionsCol, MeetingError, meetingsCol, toAction, toMeeting } from "@/lib/meetings/server";

// POST /api/college/meeting-actions/[id]/files (the assignee, multipart "file") -> 201 { file: { path, name, size, type } }
//   Stores one file of the work before it is submitted (../submit then names it). PDF, Word, Excel, PowerPoint, CSV,
//   text or an image, at most 4 MB; the bytes decide the type. Only while the item is To Do or Returned.
// GET  /api/college/meeting-actions/[id]/files?path= -> the file, as a download
//   For anyone who can open the meeting (the assignee included). Only this action item's own files.

const ROLES = ["PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL"] as const;

async function load(collegeId: string, id: string) {
  const db = getAdminDb();
  const aSnap = await actionsCol(db, collegeId).doc(id).get();
  if (!aSnap.exists) throw new MeetingError(404, "Action item not found. It may have been deleted.", "NOT_FOUND");
  const action = toAction(aSnap.id, aSnap.data()!);
  const mSnap = await meetingsCol(db, collegeId).doc(action.meetingId).get();
  if (!mSnap.exists) throw new MeetingError(404, "Meeting not found. It may have been deleted.", "NOT_FOUND");
  return { db, action, meeting: toMeeting(mSnap.id, mSnap.data()!) };
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember(...ROLES);
    const { id } = await params;
    const { action, meeting } = await load(session.collegeId, id);
    if (action.assigneeUid !== session.uid) throw new MeetingError(403, "Only the person this action item is assigned to can attach files.", "FORBIDDEN");
    if ((action.status !== "ASSIGNED" && action.status !== "RETURNED") || meeting.status === "CLOSED") {
      throw new MeetingError(409, "Files can be attached only while the action item is waiting for your work.", "BAD_STATE");
    }

    let form: FormData;
    try { form = await request.formData(); } catch { throw new MeetingError(400, "Send the file as multipart form data.", "INVALID"); }
    const file = form.get("file");
    if (!file || typeof file === "string") throw new MeetingError(400, "Choose a file to attach.", "INVALID");
    if (file.size > ACTION_FILE_MAX_BYTES) throw new MeetingError(400, `"${file.name}" is ${formatBytes(file.size)}. A file can be at most ${formatBytes(ACTION_FILE_MAX_BYTES)}.`, "INVALID");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.byteLength === 0) throw new MeetingError(400, `"${file.name}" is empty.`, "INVALID");
    const kind = detectActionFileKind(bytes, file.name);
    if (!kind) throw new MeetingError(400, `"${file.name}" can't be attached. Attach a ${ACTION_FILE_TYPES_LABEL} file.`, "INVALID");

    const path = `${actionFileFolder(session.collegeId, id)}${randomUUID()}.${kind}`;
    const name = cleanFileName(file.name, kind);
    await getAdminStorage().bucket().file(path).save(Buffer.from(bytes), {
      resumable: false,
      metadata: { contentType: CONTENT_TYPE[kind], metadata: { name, uploadedBy: session.uid } },
    });
    return NextResponse.json({ file: { path, name, size: bytes.byteLength, type: CONTENT_TYPE[kind] } }, { status: 201 });
  } catch (err) {
    return failure("meeting-actions/[id]/files POST", err);
  }
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember(...ROLES, "MANAGEMENT");
    const { id } = await params;
    const path = new URL(request.url).searchParams.get("path") ?? "";
    const notFound = new MeetingError(404, "File not found. It may have been deleted.", "NOT_FOUND");
    if (!path.startsWith(actionFileFolder(session.collegeId, id)) || path.includes("..")) throw notFound;
    const { db, action, meeting } = await load(session.collegeId, id);
    const actor = await actorFrom(db, session, session.collegeId);
    if (action.assigneeUid !== session.uid && !canViewMeeting(meeting, actor)) throw notFound;

    const file = getAdminStorage().bucket().file(path);
    const [exists] = await file.exists();
    if (!exists) throw notFound;
    const [meta] = await file.getMetadata();
    const [buf] = await file.download();
    const name = String((meta.metadata as Record<string, unknown> | undefined)?.name ?? path.split("/").pop());
    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": meta.contentType || "application/octet-stream",
        "Content-Disposition": `attachment; filename="${name.replace(/[^\x20-\x7e]|"/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return failure("meeting-actions/[id]/files GET", err);
  }
}
