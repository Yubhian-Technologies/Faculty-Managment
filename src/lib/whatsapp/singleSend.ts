import type { DocumentReference, Firestore } from "firebase-admin/firestore";
import { getMessage, PERMANENT_WA_ERRORS, retryMessage, sendTemplate, TreeexError, type CallOptions } from "./treeex";
import { canRetry, countRecipients, fromTreeexStatus, type RecipientStatus } from "./midReport";
import type { TemplateSetting } from "./rules";

// Automatic WhatsApp messages, sent ONE BY ONE (POST /v1/messages with the template's Template ID + Channel ID - the
// path HOD WhatsApp Notifications use and Treeex delivers; a JSON batch carries no channel and was left pending).
//  - queueRun: the run's messages are stored per student at whatsappRuns/{runId}/messages/{m00000} (QUEUED, full number
//    server side only) before anything is sent.
//  - sendQueued: sends them in order, paced under Treeex's 120 requests a minute, until the tick's time is up; each
//    message has its own Idempotency-Key (run + message + attempt) saved with it, so a repeated tick replays, never
//    sends twice. A refusal is FAILED with Treeex's code; a network error leaves it QUEUED (same key next tick).
//  - refreshRun: reads the status of messages not yet delivered / read / failed (GET /v1/messages/{id}).
//  - summarizeRun: the run's counts (sent, delivered, read, failed, pending) and whether it is still open.
//  - retryFailed (College Admin's Retry Failed): Treeex's retry for a failed message it marks retryable; a message
//    Treeex refused before sending goes back to QUEUED with a new attempt key. Permanent WhatsApp errors never.

type Db = Firestore;
export const messagesCol = (run: DocumentReference) => run.collection("messages");
const msgId = (i: number) => `m${String(i).padStart(5, "0")}`;

export interface RunMessage {
  i: number; studentId: string; rollNumber: string; name: string; to: string; variables: string[];
  status: RecipientStatus; attempt: number; key: string;
  messageId?: string | null; errorCode?: string | null; errorMessage?: string | null; isRetryable?: boolean | null;
  sentAt?: string; checkedAt?: string; updatedAt: string;
}

/** How long a tick may keep sending, and the gap between Treeex calls (shared by every college in one tick). */
export interface SendBudget { deadline: number; lastCall: number; gapMs: number; sleep: (ms: number) => Promise<void>; call?: CallOptions }
export const makeBudget = (ms: number, extra: Partial<SendBudget> = {}): SendBudget =>
  ({ deadline: Date.now() + ms, lastCall: 0, gapMs: 520, sleep: (t) => new Promise((r) => setTimeout(r, t)), ...extra });
const hasTime = (b: SendBudget) => Date.now() < b.deadline;
async function pace(b: SendBudget) {
  const gap = b.gapMs - (Date.now() - b.lastCall);
  if (gap > 0) await b.sleep(gap);
  b.lastCall = Date.now();
}

const keyOf = (collegeId: string, runId: string, i: number, attempt: number) => `WA-${collegeId}-${runId}-${i}-a${attempt}`;

/** Stores the run's messages (QUEUED). Idempotent: the same run id + index is the same document. */
export async function queueRun(db: Db, collegeId: string, run: DocumentReference, planned: { studentId: string; rollNumber: string; name: string; to: string; variables: string[] }[]) {
  const now = new Date().toISOString();
  for (let s = 0; s < planned.length; s += 400) {
    const b = db.batch();
    planned.slice(s, s + 400).forEach((p, k) => {
      const i = s + k;
      const m: RunMessage = { i, studentId: p.studentId, rollNumber: p.rollNumber, name: p.name, to: p.to, variables: p.variables, status: "QUEUED", attempt: 0, key: keyOf(collegeId, run.id, i, 0), updatedAt: now };
      b.set(messagesCol(run).doc(msgId(i)), m);
    });
    await b.commit();
  }
}

/** Sends the run's QUEUED messages in order while the tick has time. Returns how many were handed to Treeex / refused. */
export async function sendQueued(run: DocumentReference, t: TemplateSetting, budget: SendBudget): Promise<{ sent: number; failed: number; stoppedEarly: boolean }> {
  let sent = 0, failed = 0;
  while (hasTime(budget)) {
    // Document-id order (m00000, m00001 ...) - no orderBy, so no extra index.
    const snap = await messagesCol(run).where("status", "==", "QUEUED").limit(50).get();
    if (snap.empty) return { sent, failed, stoppedEarly: false };
    for (const d of snap.docs) {
      if (!hasTime(budget)) return { sent, failed, stoppedEarly: true };
      const m = d.data() as RunMessage;
      await pace(budget);
      const now = new Date().toISOString();
      try {
        const res = await sendTemplate({ to: m.to, template: t.template, templateId: t.templateId, channelId: t.channelId, languageCode: t.languageCode, variables: m.variables, idempotencyKey: m.key }, budget.call);
        await d.ref.update({ status: res.messageId ? fromTreeexStatus(res.status) : "SUBMITTED", messageId: res.messageId || null, sentAt: now, updatedAt: now, errorCode: null, errorMessage: null });
        sent += 1;
      } catch (err) {
        if (!(err instanceof TreeexError)) return { sent, failed, stoppedEarly: true }; // outcome unknown: stays QUEUED, same key next tick
        if (err.status === 429) return { sent, failed, stoppedEarly: true }; // still rate-limited after backing off: next tick
        await d.ref.update({ status: "FAILED", errorCode: err.code, errorMessage: err.message.slice(0, 300), isRetryable: err.status >= 500, updatedAt: now });
        failed += 1;
      }
    }
  }
  return { sent, failed, stoppedEarly: true };
}

const OPEN_STATES: RecipientStatus[] = ["SUBMITTED", "SENT"];

/** Reads Treeex's status for messages still on their way (oldest check first), while the tick has time. */
export async function refreshRun(run: DocumentReference, budget: SendBudget, max = 150): Promise<number> {
  const snap = await messagesCol(run).where("status", "in", OPEN_STATES).limit(400).get();
  const list = snap.docs.sort((a, b) => String(a.get("checkedAt") ?? "").localeCompare(String(b.get("checkedAt") ?? ""))).slice(0, max);
  let n = 0;
  for (const d of list) {
    if (!hasTime(budget)) break;
    const m = d.data() as RunMessage;
    if (!m.messageId) continue;
    await pace(budget);
    const now = new Date().toISOString();
    try {
      const info = await getMessage(m.messageId, budget.call);
      await d.ref.update({ status: fromTreeexStatus(info.status), errorCode: info.errorCode, errorMessage: info.errorMessage, isRetryable: info.isRetryable, checkedAt: now, updatedAt: now });
      n += 1;
    } catch (err) {
      if (!(err instanceof TreeexError)) break;
      await d.ref.update({ checkedAt: now });
    }
  }
  return n;
}

/** The run's counts (the shape the screens read) and whether it is finished: nothing queued, nothing on its way. */
export async function summarizeRun(run: DocumentReference, startedAt: string, now = Date.now()) {
  const snap = await messagesCol(run).select("status").get();
  const c = countRecipients(snap.docs.map((d) => d.get("status") as RecipientStatus));
  const counts = {
    total_recipients: c.total, queued: c.queued, sent: c.total - c.queued - c.failed, delivered: c.delivered, read: c.read,
    failed: c.failed, pending: c.queued + c.submitted + c.sent,
  };
  const stale = now - Date.parse(startedAt) > 2 * 86_400_000;
  const done = c.queued === 0 && c.submitted + c.sent === 0;
  const batchStatus = c.queued > 0 ? "sending" : done ? "completed" : "awaiting delivery";
  return { counts, batchStatus, open: !(done || stale) };
}

/** Retry Failed: Treeex's retry for failed messages it marks retryable; refused-before-sending ones are queued again. */
export async function retryFailed(collegeId: string, run: DocumentReference, opt?: CallOptions): Promise<{ retried: number; requeued: number; skipped: number }> {
  const snap = await messagesCol(run).where("status", "==", "FAILED").get();
  let retried = 0, requeued = 0, skipped = 0;
  const now = new Date().toISOString();
  for (const d of snap.docs) {
    const m = d.data() as RunMessage;
    if (m.errorCode && PERMANENT_WA_ERRORS.has(m.errorCode)) { skipped += 1; continue; }
    if (m.messageId) {
      if (!canRetry({ status: m.status, messageId: m.messageId, errorCode: m.errorCode, isRetryable: m.isRetryable })) { skipped += 1; continue; }
      try { await retryMessage(m.messageId, opt); await d.ref.update({ status: "SUBMITTED", updatedAt: now }); retried += 1; } catch { skipped += 1; }
    } else {
      const attempt = (m.attempt ?? 0) + 1;
      await d.ref.update({ status: "QUEUED", attempt, key: keyOf(collegeId, run.id, m.i, attempt), errorCode: null, errorMessage: null, updatedAt: now });
      requeued += 1;
    }
  }
  return { retried, requeued, skipped };
}

/** Refresh Status (a viewer's button): reads Treeex's status for the run's messages still on their way now, instead
 *  of waiting for the 15-minute tick - read only, never sends. One refresh per run at a time (`manualRefreshUntil`,
 *  claimed in a transaction; a second press within it just reads what is stored), at most `ms` of Treeex calls
 *  (oldest check first; pressing again continues), then the run's counts. */
export async function refreshRunNow(run: DocumentReference, ms = 40_000): Promise<{ checked: number; busy: boolean }> {
  const db = run.firestore;
  const now = Date.now();
  const claimed = await db.runTransaction(async (tx) => {
    const r = (await tx.get(run)).data() as { mode?: string; manualRefreshUntil?: number } | undefined;
    if (!r || r.mode !== "SINGLE") return false;
    if ((r.manualRefreshUntil ?? 0) > now) return false;
    tx.update(run, { manualRefreshUntil: now + ms + 5_000 });
    return true;
  });
  if (!claimed) return { checked: 0, busy: true };
  try {
    const checked = await refreshRun(run, makeBudget(ms));
    const r = (await run.get()).data() as { startedAt: string };
    const sum = await summarizeRun(run, r.startedAt);
    await run.update({ counts: sum.counts, batchStatus: sum.batchStatus, open: sum.open, polledAt: new Date().toISOString(), manualRefreshUntil: 0 });
    return { checked, busy: false };
  } catch (err) {
    await run.update({ manualRefreshUntil: 0 }).catch(() => undefined);
    throw err;
  }
}
