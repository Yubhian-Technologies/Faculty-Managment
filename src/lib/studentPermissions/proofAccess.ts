import type { Firestore } from "firebase-admin/firestore";
import { ApprovalError } from "@/lib/approvals";
import { getRequest } from "./queries";
import { proofObjectOf } from "./rules";
import type { ProofKind } from "./proofLink";
import type { ActingUser } from "./types";

// Which storage object a viewer may be sent to. The decision is made here, from the request the viewer may see (or from the
// viewer's own upload folder), never from a path or link the browser names on its own.

export interface ProofObject { bucket: string; object: string }

const notFound = () => new ApprovalError("NOT_FOUND", "Document not found. It may have been deleted.", 404);
const rootOf = (collegeId: string) => `student-permission-proofs/${collegeId}/`;

function inCollege(o: ProofObject | null, collegeId: string): ProofObject {
  if (!o || !o.object.startsWith(rootOf(collegeId)) || o.object.includes("..")) throw notFound();
  return o;
}

/** A document of a request the viewer may see (the same answer for "no such request" and "not yours"). */
export async function proofObjectForRequest(db: Firestore, user: ActingUser, id: string, kind: ProofKind, index: number): Promise<ProofObject> {
  const req = await getRequest(db, user, id);
  const files = kind === "after" ? req.payload.afterProof?.files ?? [] : req.payload.proof ?? [];
  const file = Number.isInteger(index) && index >= 0 ? files[index] : undefined;
  if (!file) throw notFound();
  return inCollege(proofObjectOf(file.url), user.collegeId);
}

/** A file the viewer uploaded and has not submitted yet: only inside the viewer's own upload folder. */
export function proofObjectForDraft(user: ActingUser, url: string): ProofObject {
  const o = inCollege(proofObjectOf(url), user.collegeId);
  if (!o.object.startsWith(`${rootOf(user.collegeId)}${user.uid}/`)) throw notFound();
  return o;
}
