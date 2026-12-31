import type { Firestore } from "firebase-admin/firestore";
import { ApprovalError } from "@/lib/approvals";
import { canView } from "./queries";
import { answersForRequest } from "./register";
import { proofObjectOf } from "./rules";
import { PERMISSION_KIND, type ActingUser, type PermissionPayload } from "./types";
import { store } from "./wiring";

// Who may open a proof file. Uploaders see their own files (the form previews them before a request exists); everyone else
// only through a request they can see that carries the file. Every refusal is "not found", so paths can't be probed.

const gone = () => new ApprovalError("NOT_FOUND", "File not found. It may have been deleted.", 404);

/** The storage object to send for the stored link `url`, once `user` is allowed to see it. */
export async function proofObjectFor(db: Firestore, user: ActingUser, bucket: string, url: string, requestId?: string): Promise<string> {
  const file = proofObjectOf(url);
  const folder = `student-permission-proofs/${user.collegeId}/`;
  if (!file || file.bucket !== bucket || !file.object.startsWith(folder) || file.object.includes("..")) throw gone();
  if (file.object.startsWith(`${folder}${user.uid}/`)) return file.object;
  if (!requestId) throw gone();
  const req = await store(db).get<PermissionPayload>(user.collegeId, requestId);
  if (!req || req.kind !== PERMISSION_KIND || !((await canView(db, user, req)) || (await answersForRequest(db, user, req)))) throw gone();
  const files = [...(req.payload.proof ?? []), ...(req.payload.afterProof?.files ?? [])];
  if (!files.some((f) => proofObjectOf(f.url)?.object === file.object)) throw gone();
  return file.object;
}
