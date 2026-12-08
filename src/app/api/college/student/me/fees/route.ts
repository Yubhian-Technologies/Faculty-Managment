export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { liveCheckPayments, OWN_PAYMENT_LIVE_WINDOW_MS } from "@/lib/payments/liveCheck";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { findOwnStudent } from "@/lib/students/ownContext";
import { passwordChangeRequired, passwordChangeRequiredResponse } from "@/lib/students/passwordGate";
import { activeCcavenue, receiptCollege, paymentOf, paymentRefs } from "@/lib/payments/server";
import { minimumOnline } from "@/lib/fees/online";
import { feeRefs, govtReleasesFor } from "@/lib/fees/server";
import { govtInstalments, instalmentStates, releaseState } from "@/lib/fees/rules";
import { minimumOnlineWith, permissionState, reasonLabel } from "@/lib/fees/permission";
import { currentPermissionOf } from "@/lib/fees/permissionServer";
import { codeOf, departmentCodes, receiptClassLine } from "@/lib/fees/classLine";
import type { FeeReceipt, StudentFeeAccount } from "@/types/fees";

// The signed-in student's own fees (always resolved from the session): each academic year's account - fee by head
// (the government's FR part, concessions, what the student pays), instalments with what is paid / due / overdue - and their receipts (with the college
// letterhead, to print).
export async function GET() {
  try {
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();
    const own = await findOwnStudent(db, session.collegeId, session.uid);
    if (!own.ok) return NextResponse.json({ error: "Your login is not linked to a student record yet. Contact your College Office." }, { status: 404 });
    if (passwordChangeRequired(own.student)) return passwordChangeRequiredResponse();
    const refs = feeRefs(db, session.collegeId);
    // An online fee payment still "not completed" is asked about at CCAvenue FIRST (lib/payments/liveCheck.ts), so a
    // student who paid in a UPI app and never came back through the return page sees it paid - and the balance and
    // receipt below already include it.
    const payCol = paymentRefs(db, session.collegeId).payments;
    const mine = (await payCol.where("studentUid", "==", session.uid).get()).docs.map((d) => paymentOf(d.id, d.data())).filter((p) => p.purpose?.kind === "FEE");
    const changed = await liveCheckPayments(db, session.collegeId, mine, { uid: session.uid, name: own.student.name ?? "Student" });
    const pendingRaw = changed ? (await payCol.where("studentUid", "==", session.uid).get()).docs.map((d) => paymentOf(d.id, d.data())).filter((p) => p.purpose?.kind === "FEE") : mine;
    const now = Date.now();
    // Payments still being confirmed (started in the last 2 hours) - the Fees page shows them and keeps checking.
    const pendingPayments = pendingRaw.filter((p) => p.status === "INITIATED" && now - Date.parse(p.createdAt) < OWN_PAYMENT_LIVE_WINDOW_MS)
      .map((p) => ({ id: p.id, amount: p.amount, createdAt: p.createdAt, lastCheckedAt: p.lastCheckedAt ?? null }));
    const [acc, rec, college, ccav] = await Promise.all([
      refs.accounts.where("studentId", "==", own.student.id).get(),
      refs.receipts.where("studentId", "==", own.student.id).get(),
      receiptCollege(db, session.collegeId),
      activeCcavenue(db, session.collegeId).catch(() => null),
    ]);
    // Each account's current fee payment permission (own accounts only).
    const perms = new Map(await Promise.all(acc.docs.map(async (d) => [d.id, await currentPermissionOf(db, session.collegeId, d.id).catch(() => null)] as const)));
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    // FR: what the government released, per government instalment (own accounts only).
    const govtBy = new Map(await Promise.all(acc.docs.map(async (d) => {
      const a = d.data() as StudentFeeAccount;
      const list = a.funding === "FR" && a.govtShare > 0 ? await govtReleasesFor(db, session.collegeId, a).catch(() => []) : [];
      return [d.id, govtInstalments(list)] as const;
    })));
    const accounts = acc.docs.map((d) => d.data() as StudentFeeAccount).sort((a, b) => b.academicYear.localeCompare(a.academicYear)).map((a) => ({
      id: a.id, academicYear: a.academicYear, courseName: a.courseName, batch: a.batch, category: a.category, funding: a.funding,
      heads: a.heads.map((h) => ({ headId: h.headId, name: h.name, amount: h.amount, govt: h.govt, concession: h.concession, student: h.student })), gross: a.gross,
      concessions: a.concessions.map((c) => ({ amount: c.amount, reason: c.reason, headName: c.headName ?? null })), concessionTotal: a.concessionTotal,
      govtShare: a.govtShare, studentShare: a.studentShare, paid: a.paid, balance: a.balance, status: a.status,
      // FR: how much of the government's part has been released to the college (never the student's to pay).
      release: a.category === "A" ? releaseState(a) : null,
      govtInstalments: (govtBy.get(a.id) ?? []).map((g) => ({ instalment: g.instalment, released: g.released, receivedOn: g.receivedOn })),
      instalments: instalmentStates(a, today),
      minOnline: minimumOnlineWith(a, perms.get(a.id) ?? null, today, minimumOnline(a)),
      permission: (() => {
        const p = perms.get(a.id);
        if (!p) return null;
        const s = permissionState(p, a, today);
        if (s.owed <= 0 && s.status !== "MISSED") return null;
        return { kind: p.kind, parts: p.parts, amount: p.amount, reason: reasonLabel(p.reason, p.reasonText), grantedBy: `${p.grantedBy.name} (${p.grantedBy.role})`, status: s.status, paidTowards: s.paidTowards, owed: s.owed, next: s.next };
      })(),
    }));
    // Each receipt's class line ("I B.Tech. ECE") from its fee account (the year of study is kept there).
    const codes = await departmentCodes(db, session.collegeId).catch(() => new Map<string, string>());
    const accById = new Map(acc.docs.map((d) => [d.id, d.data() as StudentFeeAccount]));
    const receipts = rec.docs.map((d) => d.data() as FeeReceipt).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((r) => ({ classLine: receiptClassLine(accById.get(r.accountId)?.year ?? null, r.courseName, codeOf(codes, r.department), r.department), id: r.id, receiptNo: r.receiptNo, academicYear: r.academicYear, amount: r.amount, mode: r.mode, reference: r.reference, paidOn: r.paidOn, allocation: r.allocation, cancelled: !!r.cancelled, source: r.source, rollNumber: r.rollNumber, name: r.name, department: r.department, section: r.section, courseName: r.courseName, bank: r.bank ?? "" }));
    // Online payment (CCAvenue) shows only while the college's account is on.
    return NextResponse.json({ accounts, receipts, college, today, onlinePay: !!ccav, pendingPayments });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    console.error("[student/me/fees GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
