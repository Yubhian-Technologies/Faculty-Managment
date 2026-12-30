import type { Firestore } from "firebase-admin/firestore";
import { istDateFromParts, istDayBounds } from "@/lib/attendance/istTime";
import { feeRefs } from "@/lib/fees/server";
import type { FeeReceipt } from "@/types/fees";
import type { IssuedCertificate } from "@/types/certification";
import { ACTION_SECTIONS, actionLabel, detailText, istClock, sectionOfAction, type ActionSection, type DayReport, type ReportSection } from "./model";

const AUDIT_LIMIT = 3000;
export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const money = (n: number) => `Rs. ${n.toLocaleString("en-IN")}`;

/** Everything the College Office did on one day (IST): fees taken, certificates issued, and the logged actions on certificates, permissions, gate passes, students and leave. */
export async function buildDayReport(db: Firestore, collegeId: string, date: string): Promise<DayReport> {
  const [y, m, d] = date.split("-").map(Number);
  const { start, end } = istDayBounds(istDateFromParts(y, m, d));
  const college = db.collection("colleges").doc(collegeId);

  const [receiptSnap, issuedSnap, auditSnap] = await Promise.all([
    feeRefs(db, collegeId).receipts.where("paidOn", "==", date).get(),
    college.collection("issuedCertificates").where("issuedAt", ">=", start.toISOString()).where("issuedAt", "<", end.toISOString()).get(),
    college.collection("auditLogs").where("timestamp", ">=", start).where("timestamp", "<", end).orderBy("timestamp").limit(AUDIT_LIMIT).get(),
  ]);

  const receipts = receiptSnap.docs.map((x) => x.data() as FeeReceipt).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const live = receipts.filter((r) => !r.cancelled);
  const collected = live.reduce((n, r) => n + r.amount, 0);
  const byMode = new Map<string, number>();
  for (const r of live) byMode.set(r.mode, (byMode.get(r.mode) ?? 0) + r.amount);

  const issued = issuedSnap.docs.map((x) => x.data() as IssuedCertificate).sort((a, b) => a.issuedAt.localeCompare(b.issuedAt));

  const grouped = new Map<ActionSection, (string | number)[][]>();
  for (const doc of auditSnap.docs) {
    const e = doc.data() as { action?: string; performedByName?: string; details?: Record<string, unknown>; timestamp?: { toDate?: () => Date } };
    const section = sectionOfAction(e.action ?? "");
    if (!section) continue;
    const at = e.timestamp?.toDate?.();
    const rows = grouped.get(section) ?? [];
    rows.push([rows.length + 1, at ? istClock(at) : "", actionLabel(e.action ?? ""), e.performedByName || "System", detailText(e.details)]);
    grouped.set(section, rows);
  }

  const sections: ReportSection[] = [
    {
      key: "FEES",
      title: "Fee Collection",
      note: receipts.length ? `${live.length} receipt${live.length === 1 ? "" : "s"}, ${money(collected)} collected${[...byMode].map(([k, v]) => ` · ${k} ${money(v)}`).join("")}.` : "No fee receipts on this day.",
      headers: ["S.No", "Receipt No", "Regd. No", "Name", "Department", "Section", "Amount (Rs.)", "Mode", "Reference", "Received By", "Status"],
      rows: receipts.map((r, i) => [i + 1, r.receiptNo, r.rollNumber, r.name, r.department, r.section, r.amount, r.mode, r.reference || "", r.byName || (r.source === "ONLINE" ? "Online payment" : ""), r.cancelled ? "Cancelled" : "Received"]),
    },
    {
      key: "CERTIFICATES_ISSUED",
      title: "Certificates Issued",
      note: issued.length ? `${issued.length} certificate${issued.length === 1 ? "" : "s"} issued.` : "No certificates issued on this day.",
      headers: ["S.No", "Certificate No", "Certificate", "Regd. No", "Name", "Department", "Issued By", "Fee Receipt", "Status"],
      rows: issued.map((c, i) => [i + 1, c.certificateNumber, c.typeName, c.studentRollNumber, c.studentName, c.studentDepartment, c.issuedByName, c.feeReceiptNo ?? "", c.revoked ? "Revoked" : "Valid"]),
    },
    ...ACTION_SECTIONS.map((s): ReportSection => {
      const rows = grouped.get(s.key) ?? [];
      return { key: s.key, title: s.title, note: rows.length ? `${rows.length} action${rows.length === 1 ? "" : "s"}. ${s.note}` : `No actions on this day. ${s.note}`, headers: ["S.No", "Time", "Action", "Done By", "Details"], rows };
    }),
  ];

  const count = (k: ActionSection) => grouped.get(k)?.length ?? 0;
  return {
    date,
    truncated: auditSnap.size >= AUDIT_LIMIT,
    summary: [
      { label: "Fee Collected", section: "FEES", value: money(collected) },
      { label: "Fee Receipts", section: "FEES", value: String(live.length) },
      { label: "Certificates Issued", section: "CERTIFICATES_ISSUED", value: String(issued.length) },
      { label: "Certificate Actions", section: "CERTIFICATE_ACTIONS", value: String(count("CERTIFICATE_ACTIONS")) },
      { label: "Permissions", section: "PERMISSIONS", value: String(count("PERMISSIONS")) },
      { label: "Gate Passes", section: "GATE_PASSES", value: String(count("GATE_PASSES")) },
      { label: "Student Detail Changes", section: "STUDENT_CHANGES", value: String(count("STUDENT_CHANGES")) },
      { label: "Leave Actions", section: "LEAVE", value: String(count("LEAVE")) },
    ],
    sections,
  };
}
