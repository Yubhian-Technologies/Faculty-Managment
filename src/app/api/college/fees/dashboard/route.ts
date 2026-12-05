export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { paymentErrorResponse } from "@/lib/payments/server";
import { requireFeesCollector } from "@/lib/fees/http";
import { FeeError, feeRefs } from "@/lib/fees/server";
import { ACADEMIC_YEAR_RE } from "@/lib/fees/rules";
import { buildFeeDashboard, type DashPayment } from "@/lib/fees/dashboard";
import { currentPermissionsByAccount } from "@/lib/fees/permissionServer";
import type { FeeConcessionRequest, FeeReceipt, StudentFeeAccount } from "@/types/fees";
import type { Payment } from "@/types/payments";

// Accounts > Fees > Dashboard (?collegeId), and the College Office's Fees > Dashboard for its OWN college
// (requireFeesCollector - same rule as Collect): GET ?academicYear=&courseKey=&batch=&department=&year= - the year's fee position (raised,
// collected, balance, overdue, by bank account / head / category / class / department / instalment, overdue ageing,
// defaulters), money in by date and mode, and the online payments' outcomes. Read only. lib/fees/dashboard.ts.
export async function GET(request: Request) {
  try {
    const db = getAdminDb();
    const session = await requireFeesCollector(db, request);
    const sp = new URL(request.url).searchParams;
    const academicYear = sp.get("academicYear") ?? "";
    if (!ACADEMIC_YEAR_RE.test(academicYear)) throw new FeeError("Select the academic year.");
    const courseKey = sp.get("courseKey") ?? "", batch = sp.get("batch") ?? "", department = sp.get("department") ?? "", year = Number(sp.get("year") ?? "") || null;
    const refs = feeRefs(db, session.collegeId);
    let q = refs.accounts.where("academicYear", "==", academicYear);
    if (courseKey) q = q.where("courseKey", "==", courseKey);
    if (batch) q = q.where("batch", "==", batch);
    const [acc, rec, pay, conc, depts, permissions] = await Promise.all([
      q.get(),
      refs.receipts.where("academicYear", "==", academicYear).get(),
      refs.college.collection("payments").where("purpose.kind", "==", "FEE").get(),
      refs.concessionRequests.where("status", "==", "PENDING").get(),
      refs.college.collection("departments").get(),
      currentPermissionsByAccount(db, session.collegeId, academicYear),
    ]);
    const all = acc.docs.map((d) => d.data() as StudentFeeAccount);
    // Branch / year of study pickers come from the year's fees before those two filters.
    const options = {
      departments: [...new Set(all.map((a) => a.department).filter(Boolean))].sort(),
      years: [...new Set(all.map((a) => a.year).filter((y): y is number => typeof y === "number"))].sort((a, b) => a - b),
    };
    const accounts = all.filter((a) => (!department || a.department === department) && (!year || a.year === year));
    const deptCodes = Object.fromEntries(depts.docs.map((d) => [String(d.get("name") ?? ""), String(d.get("code") ?? d.get("shortName") ?? "")]).filter(([n, c]) => n && c));
    const ids = new Set(accounts.map((a) => a.id));
    const filtered = !!(courseKey || batch || department || year);
    const receipts = rec.docs.map((d) => d.data() as FeeReceipt).filter((r) => !filtered || ids.has(r.accountId));
    const payments: DashPayment[] = pay.docs.map((d) => d.data() as Payment)
      .filter((p) => p.purpose.kind === "FEE" && p.purpose.academicYear === academicYear && (!filtered || ids.has(p.purpose.accountId)))
      .map((p) => ({ status: p.status, amount: p.amount, needsRefund: p.needsRefund, createdAt: p.createdAt }));
    const pendingConcessions = conc.docs.map((d) => d.data() as FeeConcessionRequest)
      .filter((r) => r.academicYear === academicYear && (!filtered || ids.has(r.accountId))).length;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    return NextResponse.json({ ...buildFeeDashboard({ accounts, receipts, payments, pendingConcessions, today, permissions }), options, deptCodes });
  } catch (err) {
    return paymentErrorResponse(err, "[college/fees/dashboard GET]");
  }
}
