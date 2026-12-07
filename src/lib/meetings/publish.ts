import type { Firestore } from "firebase-admin/firestore";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { batchNotify, notifyRole } from "@/lib/notify";
import type { Outcome } from "./server";

/**
 * Sends the notifications and audit entries an operation produced. Runs AFTER the change is saved and never throws:
 * a failed notification must not turn a saved change into an error response.
 */
export async function publish(db: Firestore, collegeId: string, actor: { uid: string; name: string }, outcome: Pick<Outcome<unknown>, "notices" | "audits">): Promise<void> {
  const jobs: Promise<unknown>[] = [];
  for (const n of outcome.notices) {
    if (n.toUids?.length) jobs.push(batchNotify(db, collegeId, n.toUids, n.type, n.title, n.message, n.link));
    for (const role of n.toRoles ?? []) jobs.push(notifyRole(db, collegeId, role, n.type, n.title, n.message, n.link));
  }
  for (const a of outcome.audits) {
    jobs.push(writeAuditLogSafe(db, collegeId, { action: a.action, performedBy: actor.uid, performedByName: actor.name, targetId: a.targetId, details: a.details }));
  }
  const results = await Promise.allSettled(jobs);
  for (const r of results) if (r.status === "rejected") console.error("[meetings publish]", r.reason);
}
