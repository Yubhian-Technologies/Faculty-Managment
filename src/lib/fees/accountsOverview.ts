import type { Firestore } from "firebase-admin/firestore";
import { feeDashboardFor } from "./dashboardServer";
import { academicYearOf } from "./rules";
import { actingUser } from "@/lib/eventRequests/http";
import { listInbox } from "@/lib/eventRequests/service";
import type { SessionPayload } from "@/lib/auth/verifySession";
import type { PayrollRun } from "@/types/payroll";

// Accounts > Dashboard: every college of the Accounts login's location in one view (read only) - each college's fee
// position for the current academic year (the same figures as its Fee Dashboard, lib/fees/dashboardServer.ts), this
// month's payroll run, event requests waiting for Accounts, and online payments needing attention. Cached 5 min per
// location (or the Super Admin's whole list).

export interface CollegeOverview {
  id: string; name: string;
  fees: null | {
    students: number; raised: number; payable: number; collected: number; balance: number; overdue: number; overdueStudents: number;
    govtShare: number; govtReceived: number; frNotReleased: number; today: number; todayCount: number; month: number;
    online7: { success: number; amount: number; failed: number }; needsRefund: number; onlinePending: number;
  };
  payroll: null | { month: string; status: PayrollRun["status"]; employees: number; net: number; paidOn: string | null; shortfalls: number };
  eventRequests: number;
}

const cache = new Map<string, { at: number; value: { academicYear: string; month: string; colleges: CollegeOverview[] } }>();
const TTL = 5 * 60_000;

export async function accountsOverview(db: Firestore, session: SessionPayload, colleges: { id: string; name: string }[], fresh = false) {
  const key = `${session.role}|${session.locationId ?? ""}|${colleges.map((c) => c.id).join(",")}`;
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < TTL) return hit.value;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const academicYear = academicYearOf(today);
  const month = today.slice(0, 7);
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const out: CollegeOverview[] = [];
  for (const c of colleges) {
    const college = db.collection("colleges").doc(c.id);
    const [dash, run, events, pays] = await Promise.all([
      feeDashboardFor(db, c.id, { academicYear }).catch((e) => { console.error("[accountsOverview fees]", c.id, e); return null; }),
      college.collection("payrollRuns").doc(month).get().catch(() => null),
      actingUser(db, { ...session, collegeId: c.id }).then((u) => listInbox(db, u)).then((l) => l.length).catch(() => 0),
      college.collection("payments").where("purpose.kind", "==", "FEE").get().catch(() => null),
    ]);
    let fees: CollegeOverview["fees"] = null;
    if (dash && dash.totals.students > 0) {
      const t = dash.totals;
      const p = (pays?.docs ?? []).map((d) => d.data() as { status?: string; amount?: number; createdAt?: string; needsRefund?: boolean });
      const recent = p.filter((x) => (x.createdAt ?? "") >= weekAgo);
      fees = {
        students: t.students, raised: t.raised, payable: t.payable, collected: t.collected, balance: t.balance, overdue: t.overdue, overdueStudents: t.overdueStudents,
        govtShare: t.govtShare, govtReceived: t.govtReceived, frNotReleased: t.release?.NOT_RELEASED.students ?? 0,
        today: dash.collections.today.amount, todayCount: dash.collections.today.count, month: dash.collections.month.amount,
        online7: { success: recent.filter((x) => x.status === "SUCCESS").length, amount: recent.filter((x) => x.status === "SUCCESS").reduce((n, x) => n + (x.amount ?? 0), 0), failed: recent.filter((x) => x.status === "FAILED" || x.status === "ABORTED").length },
        needsRefund: p.filter((x) => x.needsRefund).length,
        onlinePending: recent.filter((x) => x.status === "INITIATED").length,
      };
    }
    const r = run?.exists ? (run.data() as PayrollRun) : null;
    out.push({
      id: c.id, name: c.name, fees,
      payroll: r ? { month, status: r.status, employees: r.totals?.count ?? 0, net: r.totals?.net ?? 0, paidOn: r.release?.paidOn ?? null, shortfalls: (r.totals as { shortfalls?: number } | undefined)?.shortfalls ?? 0 } : null,
      eventRequests: events,
    });
  }
  const value = { academicYear, month, colleges: out };
  cache.set(key, { at: Date.now(), value });
  return value;
}
