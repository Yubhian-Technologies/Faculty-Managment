import type { Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import type { GatePassDeps } from "./ports";
import { isExpired } from "./rules";
import { expirePass, refreshPass } from "./service";
import { rememberingDirectory } from "./upToDate";
import { depsOf } from "./wiring";

// The scheduled clean-up (every 15 minutes, api/cron/permission-escalation). A request nobody decided is already refused
// and hidden from the moment its first period starts (isExpired); this stores it as EXPIRED, so nothing stays PENDING
// after the college day. It also brings today's open passes in line with the student's record, the calendar and the
// class timings, for changes the direct calls (keepCurrent.ts) did not cover. Two equality queries per college; a college
// with nothing open costs two empty ones. Each change is its own transaction that re-checks the stored pass, so running
// twice, or beside a decision, is harmless.

const COLLEGE_CONCURRENCY = 4;
const PASS_CONCURRENCY = 10;

export interface GatePassSweepReport { expired: number; updated: number; closed: number; failedColleges: string[] }

async function eachOf<T>(items: readonly T[], concurrency: number, run: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item);
  }));
}

export async function sweepCollege(base: GatePassDeps, collegeId: string): Promise<{ expired: number; updated: number; closed: number }> {
  const out = { expired: 0, updated: 0, closed: 0 };
  const now = base.clock.now();
  const [waiting, approved] = await Promise.all([base.store.pendingBatch(collegeId), base.store.approvedOn(collegeId, istDateKey(now))]);
  const deps = { ...base, directory: rememberingDirectory(base.directory) };
  await eachOf([...waiting, ...approved.filter((p) => !isExpired(p, now))], PASS_CONCURRENCY, async (pass) => {
    // Brought up to date first: the first period may have been moved later, and then the request is not overdue at all.
    const { outcome } = await refreshPass(deps, pass);
    if (outcome === "CLOSED") { out.closed += 1; return; }
    if (outcome === "UPDATED") out.updated += 1;
    if (pass.status === "PENDING" && (outcome === "UPDATED" || isExpired(pass, now)) && (await expirePass(deps, pass))) out.expired += 1;
  });
  return out;
}

export async function runGatePassSweep(db: Firestore): Promise<GatePassSweepReport> {
  const report: GatePassSweepReport = { expired: 0, updated: 0, closed: 0, failedColleges: [] };
  const deps = depsOf(db);
  const colleges = await db.collection("colleges").select().get();
  await eachOf(colleges.docs.map((d) => d.id), COLLEGE_CONCURRENCY, async (collegeId) => {
    try {
      const one = await sweepCollege(deps, collegeId);
      report.expired += one.expired;
      report.updated += one.updated;
      report.closed += one.closed;
    } catch (err) {
      console.error("[gate-pass-sweep]", collegeId, err);
      report.failedColleges.push(collegeId);
    }
  });
  return report;
}
