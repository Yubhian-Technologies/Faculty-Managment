import { compareRollNumbers } from "@/lib/students/listOrder";
import type { DocumentReference, Firestore } from "firebase-admin/firestore";
import { groupKey, runGroupsCol } from "./server";
import { messagesCol, type RunMessage } from "./singleSend";
import type { RunRow } from "./server";

// One automatic message run, class by class: which students were messaged (whatsappRunGroups) and each message's
// delivery status (the run's messages, sent one by one). Shared by the HOD's dashboard (their classes) and the
// Principal / VP / College Admin dashboard (the whole college, or one department). Numbers masked.

export type RunStudent = { studentId: string; name: string; rollNumber: string; to: string[] };
export type RunGroup = { department: string; year: number; section: string; count: number; students: RunStudent[] };
export type DeliveryCounts = { messages: number; queued: number; sent: number; delivered: number; read: number; failed: number };
export type StudentMessage = { to: string; status: string; error: string | null; at: string | null };

export const maskNumber = (to: string) => to.replace(/\d(?=\d{4})/g, "X");
export const emptyCounts = (): DeliveryCounts => ({ messages: 0, queued: 0, sent: 0, delivered: 0, read: 0, failed: 0 });

/** Adds one message to the counts (SUBMITTED / SENT = with WhatsApp, not delivered yet). Pure. */
export function countMessage(c: DeliveryCounts, status: string): void {
  c.messages += 1;
  if (status === "QUEUED") c.queued += 1;
  else if (status === "DELIVERED") c.delivered += 1;
  else if (status === "READ") c.read += 1;
  else if (status === "FAILED") c.failed += 1;
  else c.sent += 1;
}

export async function runGroupsOf(db: Firestore, collegeId: string, runId: string): Promise<RunGroup[]> {
  return (await runGroupsCol(db, collegeId).where("runId", "==", runId).get()).docs.map((d) => d.data() as RunGroup);
}

/** The run's messages per student: only `studentIds` (fetched 30 at a time), or every message of the run (null). */
export async function messagesByStudent(runRef: DocumentReference, studentIds: string[] | null): Promise<Map<string, StudentMessage[]>> {
  const out = new Map<string, StudentMessage[]>();
  const add = (m: RunMessage) => {
    const list = out.get(m.studentId) ?? [];
    list.push({ to: maskNumber(m.to), status: m.status, error: m.status === "FAILED" ? m.errorMessage ?? m.errorCode ?? null : null, at: m.sentAt ?? null });
    out.set(m.studentId, list);
  };
  if (studentIds === null) {
    const snap = await messagesCol(runRef).select("studentId", "to", "status", "errorMessage", "errorCode", "sentAt").get();
    for (const d of snap.docs) add(d.data() as RunMessage);
    return out;
  }
  for (let i = 0; i < studentIds.length; i += 30) {
    const snap = await messagesCol(runRef).where("studentId", "in", studentIds.slice(i, i + 30)).get();
    for (const d of snap.docs) add(d.data() as RunMessage);
  }
  return out;
}

/** The classes of `groups` with each student's messages, and the counts over them. */
export function classesWithStatus(groups: RunGroup[], byStudent: Map<string, StudentMessage[]>, labelOf: (g: RunGroup) => string) {
  const counts = emptyCounts();
  for (const g of groups) for (const s of g.students) for (const m of byStudent.get(s.studentId) ?? []) countMessage(counts, m.status);
  const classes = groups.map((g) => ({
    label: labelOf(g),
    students: g.students.map((s) => ({ studentId: s.studentId, name: s.name, rollNumber: s.rollNumber, to: s.to, messages: byStudent.get(s.studentId) ?? [] }))
      .sort((a, b) => compareRollNumbers(a.rollNumber, b.rollNumber)),
  })).sort((a, b) => a.label.localeCompare(b.label));
  return { counts, classes };
}

export const groupLabel = (labels: Map<string, string>) => (g: RunGroup) => labels.get(groupKey(g)) ?? `${g.department} ${g.section}`;
export const isPerMessage = (run: RunRow) => run.mode === "SINGLE";
