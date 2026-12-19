import type { Firestore } from "firebase-admin/firestore";
import { Timestamp } from "firebase-admin/firestore";
import net from "node:net";
import { istDateKey, istMidnightUTC } from "@/lib/attendance/istTime";
import { getAdminAuth, getAdminStorage } from "@/lib/firebase/admin";
import { statusCollegeTag } from "@/lib/status/collegeFilter";

// One status snapshot of the app, built from COUNT aggregations only (a count() bills one read per 1,000 index
// entries it covers, not one per document) plus a handful of single-document reads, and a few network pings
// that touch no database at all. The snapshot is stored in systemStatus/current and reused by every viewer for
// REFRESH_MS, so the page costs a few reads a day however many people open it. History is kept inside the same
// document (capped), so the page is always ONE document read. Only VIT and VWU are included (collegeFilter.ts).

export const REFRESH_MS = 5 * 60_000;
export const MAX_HISTORY = 288; // 24 hours at one point every 5 minutes
const PING_TIMEOUT_MS = 4_000;

export interface ServiceCheck { name: string; ok: boolean; ms: number; detail?: string }
export interface CollegeStat {
  id: string; name: string; tag: string;
  activeUsers: number; students: number; faculty: number;
  attendanceToday: { marked: number; present: number };
  leavesPending: number; auditEvents24h: number; auditEvents1h: number;
}
export interface JobStat { id: string; lastRunAt: number | null; ok: boolean | null; detail?: string }
export interface RuntimeInfo {
  node: string; uptimeSec: number; rssMb: number; heapUsedMb: number; heapTotalMb: number;
  platform: string; region: string | null; deployUrl: string | null; branch: string | null; deployedEnv: string;
}
export interface HistoryPoint {
  t: number; ok: boolean; firestoreMs: number; authMs: number; storageMs: number; activeUsers: number;
  events1h?: number; buildMs?: number;
}
export interface StatusSnapshot {
  generatedAt: number;
  dateKey: string;
  build: { commit: string | null; env: string; region: string | null };
  /** Our own backends: Firestore, Authentication, Storage. */
  services: ServiceCheck[];
  /** Outside services the app depends on (WhatsApp provider, payment gateway, email, Google sign-in). */
  dependencies: ServiceCheck[];
  runtime: RuntimeInfo;
  totals: { colleges: number; activeUsers: number; students: number; faculty: number; attendanceMarked: number; attendancePresent: number; leavesPending: number; auditEvents24h: number; auditEvents1h: number };
  colleges: CollegeStat[];
  /** Colleges in the database that this page deliberately leaves out (names only). */
  notShown: string[];
  jobs: JobStat[];
  /** What this snapshot itself used: aggregation queries, documents, and how long building it took. */
  snapshotCost: { aggregations: number; documents: number; buildMs: number };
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

/** Any HTTP answer below 500 means the host is up (we only care that it answers, not what it says). */
async function pingHttp(name: string, url: string): Promise<ServiceCheck> {
  return timed(name, async () => {
    const res = await fetch(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(PING_TIMEOUT_MS), cache: "no-store" });
    if (res.status >= 500) throw new Error(`HTTP ${res.status}`);
    return `HTTP ${res.status}`;
  });
}

/** A TCP connection to the mail server's port (no login, nothing sent). */
async function pingSmtp(): Promise<ServiceCheck> {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT ?? 587);
  if (!host) return { name: "Email (SMTP)", ok: false, ms: 0, detail: "Not configured" };
  return timed("Email (SMTP)", () => new Promise<string>((resolve, reject) => {
    const socket = net.connect({ host, port });
    const done = (err?: Error) => { socket.destroy(); if (err) reject(err); else resolve(`port ${port}`); };
    socket.setTimeout(PING_TIMEOUT_MS, () => done(new Error("timed out")));
    socket.once("connect", () => done());
    socket.once("error", (e) => done(e));
  }));
}

const count = async (q: { count(): { get(): Promise<{ data(): { count: number } }> } }) => (await q.count().get()).data().count;
const mb = (n: number) => Math.round((n / 1024 / 1024) * 10) / 10;

export async function collectStatus(db: Firestore, previous: StatusSnapshot | null, now = Date.now()): Promise<StatusSnapshot> {
  const t0 = Date.now();
  let aggregations = 0;
  let documents = 0;
  const agg = async (q: Parameters<typeof count>[0]) => { aggregations += 1; return count(q); };

  // Everything that touches no college data runs together with the Firestore ping.
  const [firestore, auth, storage, deps] = await Promise.all([
    // Firestore: one tiny document read (the snapshot doc itself) is the ping.
    timed("Firestore", async () => { documents += 1; await db.collection("systemStatus").doc("current").get(); }),
    timed("Authentication", async () => { await (await getAdminAuth()).listUsers(1); }),
    timed("Storage", async () => { const [exists] = await getAdminStorage().bucket().exists(); if (!exists) throw new Error("bucket not found"); }),
    Promise.all([
      pingHttp("WhatsApp (Treeex)", "https://api.treeex.in"),
      pingHttp("Payments (CCAvenue)", "https://secure.ccavenue.com"),
      pingHttp("Google Sign-in", "https://identitytoolkit.googleapis.com"),
      pingSmtp(),
    ]),
  ]);
  const services = [firestore, auth, storage];

  const collegeRefs = await db.collection("colleges").get();
  documents += collegeRefs.size;
  const shownDocs = collegeRefs.docs.filter((c) => statusCollegeTag((c.data() as { name?: string }).name, c.id));
  const notShown = collegeRefs.docs.filter((c) => !shownDocs.includes(c)).map((c) => String((c.data() as { name?: string }).name ?? c.id));
  const dayStart = Timestamp.fromDate(istMidnightUTC(new Date(now)));
  const since24h = Timestamp.fromMillis(now - 24 * 3600_000);
  const since1h = Timestamp.fromMillis(now - 3600_000);

  const colleges: CollegeStat[] = await Promise.all(shownDocs.map(async (c) => {
    const ref = c.ref;
    const [activeUsers, students, faculty, marked, present, leavesPending, auditEvents24h, auditEvents1h] = await Promise.all([
      agg(ref.collection("users").where("isActive", "==", true)),
      agg(ref.collection("students")),
      agg(ref.collection("facultyMembers").where("status", "==", "ACTIVE")),
      agg(ref.collection("attendanceRecords").where("date", "==", dayStart)),
      agg(ref.collection("attendanceRecords").where("date", "==", dayStart).where("status", "==", "PRESENT")),
      agg(ref.collection("leaveRequests").where("status", "==", "PENDING_HOD")),
      agg(ref.collection("auditLogs").where("timestamp", ">=", since24h)),
      agg(ref.collection("auditLogs").where("timestamp", ">=", since1h)),
    ]);
    const d = c.data() as { name?: string };
    return {
      id: c.id, name: d.name ?? c.id, tag: statusCollegeTag(d.name, c.id) ?? "", activeUsers, students, faculty,
      attendanceToday: { marked, present }, leavesPending, auditEvents24h, auditEvents1h,
    };
  }));
  colleges.sort((a, b) => a.tag.localeCompare(b.tag));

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
    leavesPending: sum((c) => c.leavesPending), auditEvents24h: sum((c) => c.auditEvents24h), auditEvents1h: sum((c) => c.auditEvents1h),
  };

  const mem = process.memoryUsage();
  const runtime: RuntimeInfo = {
    node: process.version, uptimeSec: Math.round(process.uptime()), rssMb: mb(mem.rss), heapUsedMb: mb(mem.heapUsed), heapTotalMb: mb(mem.heapTotal),
    platform: `${process.platform}/${process.arch}`, region: process.env.VERCEL_REGION ?? null,
    deployUrl: process.env.VERCEL_URL ?? null, branch: process.env.VERCEL_GIT_COMMIT_REF ?? null,
    deployedEnv: process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "unknown",
  };

  const buildMs = Date.now() - t0;
  const point: HistoryPoint = {
    t: now, ok: services.every((s) => s.ok),
    firestoreMs: firestore.ms, authMs: auth.ms, storageMs: storage.ms, activeUsers: totals.activeUsers,
    events1h: totals.auditEvents1h, buildMs,
  };
  const history = [...(previous?.history ?? []), point].slice(-MAX_HISTORY);

  return {
    generatedAt: now, dateKey: istDateKey(new Date(now)),
    build: { commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null, env: process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "unknown", region: process.env.VERCEL_REGION ?? null },
    services, dependencies: deps, runtime, totals, colleges, notShown, jobs,
    snapshotCost: { aggregations, documents, buildMs }, history,
  };
}
