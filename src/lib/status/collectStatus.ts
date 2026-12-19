import type { Firestore } from "firebase-admin/firestore";
import { Timestamp } from "firebase-admin/firestore";
import { istDateKey, istMidnightUTC } from "@/lib/attendance/istTime";
import { getAdminAuth, getAdminStorage } from "@/lib/firebase/admin";

// One status snapshot of the whole app, built from COUNT aggregations only (a count() bills one read per
// 1,000 index entries it covers, not one per document) plus a handful of single-document reads. The snapshot
// is stored in systemStatus/current and reused by every viewer for REFRESH_MS, so the page costs a few reads
// a day however many people open it. History is kept inside the same document (capped), so the page is
// always ONE document read.

export const REFRESH_MS = 5 * 60_000;
export const MAX_HISTORY = 288; // 24 hours at one point every 5 minutes

export interface ServiceCheck { name: string; ok: boolean; ms: number; detail?: string }
export interface CollegeStat {
  id: string; name: string;
  activeUsers: number; students: number; faculty: number;
  attendanceToday: { marked: number; present: number };
  leavesPending: number; auditEvents24h: number;
}
export interface JobStat { id: string; lastRunAt: number | null; ok: boolean | null; detail?: string }
export interface HistoryPoint { t: number; ok: boolean; firestoreMs: number; authMs: number; storageMs: number; activeUsers: number }
export interface StatusSnapshot {
  generatedAt: number;
  dateKey: string;
  build: { commit: string | null; env: string; region: string | null };
  services: ServiceCheck[];
  totals: { colleges: number; activeUsers: number; students: number; faculty: number; attendanceMarked: number; attendancePresent: number; leavesPending: number; auditEvents24h: number };
  colleges: CollegeStat[];
  jobs: JobStat[];
  /** Firestore reads this snapshot itself used - shown on the page so its own cost is visible. */
  snapshotCost: { aggregations: number; documents: number };
  history: HistoryPoint[];
}

async function timed(name: string, fn: () => Promise<string | void>): Promise<ServiceCheck> {
  const t0 = Date.now();
  try {
    const detail = await fn();
    return { name, ok: true, ms: Date.now() - t0, ...(detail ? { detail } : {}) };
  } catch (err) {
    return { name, ok: false, ms: Date.now() - t0, detail: err instanceof Error ? err.message.slice(0, 120) : "error" };
  }
}

const count = async (q: { count(): { get(): Promise<{ data(): { count: number } }> } }) => (await q.count().get()).data().count;

export async function collectStatus(db: Firestore, previous: StatusSnapshot | null, now = Date.now()): Promise<StatusSnapshot> {
  let aggregations = 0;
  let documents = 0;
  const agg = async (q: Parameters<typeof count>[0]) => { aggregations += 1; return count(q); };

  const services: ServiceCheck[] = [];
  // Firestore: one tiny document read (the lock/snapshot doc itself) is the ping.
  services.push(await timed("Firestore", async () => { documents += 1; await db.collection("systemStatus").doc("current").get(); }));
  services.push(await timed("Authentication", async () => { await (await getAdminAuth()).listUsers(1); }));
  services.push(await timed("Storage", async () => { const [exists] = await getAdminStorage().bucket().exists(); if (!exists) throw new Error("bucket not found"); }));

  const collegeRefs = await db.collection("colleges").get();
  documents += collegeRefs.size;
  const dayStart = Timestamp.fromDate(istMidnightUTC(new Date(now)));
  const since24h = Timestamp.fromMillis(now - 24 * 3600_000);

  const colleges: CollegeStat[] = await Promise.all(collegeRefs.docs.map(async (c) => {
    const ref = c.ref;
    const [activeUsers, students, faculty, marked, present, leavesPending, auditEvents24h] = await Promise.all([
      agg(ref.collection("users").where("isActive", "==", true)),
      agg(ref.collection("students")),
      agg(ref.collection("facultyMembers").where("status", "==", "ACTIVE")),
      agg(ref.collection("attendanceRecords").where("date", "==", dayStart)),
      agg(ref.collection("attendanceRecords").where("date", "==", dayStart).where("status", "==", "PRESENT")),
      agg(ref.collection("leaveRequests").where("status", "==", "PENDING_HOD")),
      agg(ref.collection("auditLogs").where("timestamp", ">=", since24h)),
    ]);
    const d = c.data() as { name?: string };
    return { id: c.id, name: d.name ?? c.id, activeUsers, students, faculty, attendanceToday: { marked, present }, leavesPending, auditEvents24h };
  }));

  // Scheduled-job heartbeats (systemJobs/*), a few small documents.
  const jobSnap = await db.collection("systemJobs").limit(30).get();
  documents += jobSnap.size;
  const jobs: JobStat[] = jobSnap.docs.map((j) => {
    const d = j.data() as { lastRunAt?: { toMillis?: () => number }; ranAt?: { toMillis?: () => number }; ok?: boolean; failed?: unknown[] };
    const at = (d.lastRunAt ?? d.ranAt)?.toMillis?.() ?? null;
    return { id: j.id, lastRunAt: at, ok: typeof d.ok === "boolean" ? d.ok : Array.isArray(d.failed) ? d.failed.length === 0 : null };
  });

  const sum = (f: (c: CollegeStat) => number) => colleges.reduce((a, c) => a + f(c), 0);
  const totals = {
    colleges: colleges.length,
    activeUsers: sum((c) => c.activeUsers), students: sum((c) => c.students), faculty: sum((c) => c.faculty),
    attendanceMarked: sum((c) => c.attendanceToday.marked), attendancePresent: sum((c) => c.attendanceToday.present),
    leavesPending: sum((c) => c.leavesPending), auditEvents24h: sum((c) => c.auditEvents24h),
  };
  const ms = (n: string) => services.find((s) => s.name === n)?.ms ?? 0;
  const point: HistoryPoint = {
    t: now, ok: services.every((s) => s.ok),
    firestoreMs: ms("Firestore"), authMs: ms("Authentication"), storageMs: ms("Storage"), activeUsers: totals.activeUsers,
  };
  const history = [...(previous?.history ?? []), point].slice(-MAX_HISTORY);

  return {
    generatedAt: now, dateKey: istDateKey(new Date(now)),
    build: { commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null, env: process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "unknown", region: process.env.VERCEL_REGION ?? null },
    services, totals, colleges, jobs,
    snapshotCost: { aggregations, documents }, history,
  };
}
