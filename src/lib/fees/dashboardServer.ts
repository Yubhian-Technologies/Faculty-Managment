import type { Firestore } from "firebase-admin/firestore";
import { feeRefs } from "./server";
import { buildFeeDashboard, type DashPayment } from "./dashboard";
import { currentPermissionsByAccount } from "./permissionServer";
import { getFacultyIdCandidates } from "@/lib/faculty/resolveFacultyMemberId";
import { loadHodStudentScope } from "@/lib/mentoring/access";
import type { FeeConcessionRequest, FeeReceipt, StudentFeeAccount } from "@/types/fees";
import type { Payment } from "@/types/payments";

// The Fee Dashboard's figures for one academic year (lib/fees/dashboard.ts buildFeeDashboard), for every viewer:
//  - Accounts / College Office (api/college/fees/dashboard): the whole college, everything;
//  - role-wise (api/college/fees/dashboard/mine): Principal / VP = whole college, HOD = their students (the same rule
//    as Fee Permissions, lib/mentoring/access.ts), class in-charge = the students of their sections. `limited` leaves
//    out the college's money matters (online payment outcomes, pending concessions); `bySection` reports the
//    "branch" rows by section.

export interface DashQuery { academicYear: string; courseKey?: string; batch?: string; department?: string; year?: number | null }

export async function feeDashboardFor(db: Firestore, collegeId: string, q: DashQuery, opts: {
  accept?: (a: StudentFeeAccount) => Promise<boolean> | boolean; limited?: boolean; bySection?: boolean;
} = {}) {
  const refs = feeRefs(db, collegeId);
  let aq = refs.accounts.where("academicYear", "==", q.academicYear);
  if (q.courseKey) aq = aq.where("courseKey", "==", q.courseKey);
  if (q.batch) aq = aq.where("batch", "==", q.batch);
  const [acc, rec, pay, conc, depts, permissions] = await Promise.all([
    aq.get(),
    refs.receipts.where("academicYear", "==", q.academicYear).get(),
    opts.limited ? Promise.resolve(null) : refs.college.collection("payments").where("purpose.kind", "==", "FEE").get(),
    opts.limited ? Promise.resolve(null) : refs.concessionRequests.where("status", "==", "PENDING").get(),
    refs.college.collection("departments").get(),
    currentPermissionsByAccount(db, collegeId, q.academicYear),
  ]);
  let all = acc.docs.map((d) => d.data() as StudentFeeAccount);
  if (opts.accept) {
    const keep: StudentFeeAccount[] = [];
    for (const a of all) if (await opts.accept(a)) keep.push(a);
    all = keep;
  }
  // Section-wise: the "branch" of each row is the student's section (an HOD / class in-charge looks at classes).
  if (opts.bySection) all = all.map((a) => ({ ...a, department: a.section || a.department || "No section" }));
  const options = {
    departments: [...new Set(all.map((a) => a.department).filter(Boolean))].sort(),
    years: [...new Set(all.map((a) => a.year).filter((y): y is number => typeof y === "number"))].sort((a, b) => a - b),
    courses: [...new Map(all.map((a) => [a.courseKey, a.courseName])).entries()].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name)),
    batchesByCourse: all.reduce<Record<string, string[]>>((m, a) => { if (a.batch) m[a.courseKey] = [...new Set([...(m[a.courseKey] ?? []), a.batch])].sort().reverse(); return m; }, {}),
  };
  const accounts = all.filter((a) => (!q.department || a.department === q.department) && (!q.year || a.year === q.year));
  const deptCodes = Object.fromEntries(depts.docs.map((d) => [String(d.get("name") ?? ""), String(d.get("code") ?? d.get("shortName") ?? "")]).filter(([n, c]) => n && c));
  const ids = new Set(accounts.map((a) => a.id));
  const filtered = !!(q.courseKey || q.batch || q.department || q.year || opts.accept);
  const receipts = rec.docs.map((d) => d.data() as FeeReceipt).filter((r) => !filtered || ids.has(r.accountId));
  const payments: DashPayment[] = (pay?.docs ?? []).map((d) => d.data() as Payment)
    .filter((p) => p.purpose.kind === "FEE" && p.purpose.academicYear === q.academicYear && (!filtered || ids.has(p.purpose.accountId)))
    .map((p) => ({ status: p.status, amount: p.amount, needsRefund: p.needsRefund, createdAt: p.createdAt }));
  const pendingConcessions = (conc?.docs ?? []).map((d) => d.data() as FeeConcessionRequest)
    .filter((r) => r.academicYear === q.academicYear && (!filtered || ids.has(r.accountId))).length;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  return { ...buildFeeDashboard({ accounts, receipts, payments, pendingConcessions, today, permissions }), options, deptCodes };
}

/** Who a role-wise viewer's students are. COLLEGE = Principal / VP (everyone). */
export type FeeViewerKind = "COLLEGE" | "HOD" | "INCHARGE";
export interface FeeViewerScope {
  kind: FeeViewerKind;
  /** Sections a class in-charge looks after (names, for the page). */
  sections: { id: string; name: string; department: string; year: number | null }[];
  accept: (a: StudentFeeAccount) => Promise<boolean> | boolean;
}

export async function feeViewerScope(db: Firestore, session: { collegeId: string; uid: string; role: string }): Promise<FeeViewerScope> {
  if (session.role === "PRINCIPAL" || session.role === "VICE_PRINCIPAL") return { kind: "COLLEGE", sections: [], accept: () => true };
  if (session.role === "HOD") {
    const scope = await loadHodStudentScope(db, session.collegeId, session.uid);
    const memo = new Map<string, Promise<boolean>>();
    return {
      kind: "HOD", sections: [],
      accept: (a) => {
        const k = `${a.department}|${a.year ?? ""}|${a.courseId}`;
        if (!memo.has(k)) memo.set(k, scope.canManage({ department: a.department, year: a.year ?? undefined, courseId: a.courseId } as never));
        return memo.get(k)!;
      },
    };
  }
  // Class in-charge: the sections whose facultyInchargeUid is this login (or, on older records, its faculty doc id),
  // and the students on them (section name + the section's department / core department + year).
  const college = db.collection("colleges").doc(session.collegeId);
  const candidates = await getFacultyIdCandidates(db, session.collegeId, session.uid);
  const secSnap = candidates.length ? await college.collection("sections").where("facultyInchargeUid", "in", candidates.slice(0, 30)).get() : null;
  const sections = (secSnap?.docs ?? []).map((d) => ({ id: d.id, name: String(d.get("name") ?? ""), department: String(d.get("department") ?? ""), year: d.get("year") == null ? null : Number(d.get("year")) }))
    .filter((s) => s.name);
  const studentIds = new Set<string>();
  for (const s of sections) {
    const snap = await college.collection("students").where("section", "==", s.name).select("department", "secondaryDepartment", "year").get();
    for (const st of snap.docs) {
      const dept = String(st.get("department") ?? ""), sec = String(st.get("secondaryDepartment") ?? "");
      if ((dept === s.department || sec === s.department) && (s.year == null || Number(st.get("year")) === s.year)) studentIds.add(st.id);
    }
  }
  return { kind: "INCHARGE", sections, accept: (a) => studentIds.has(a.studentId) };
}
