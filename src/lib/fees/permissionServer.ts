import { compareRollNumbers, compareStudentsBySectionThenRoll } from "@/lib/students/listOrder";
import type { Firestore } from "firebase-admin/firestore";
import type { FeePermission, StudentFeeAccount } from "@/types/fees";
import { requireRole } from "@/lib/auth/verifySession";
import { loadHodStudentScope } from "@/lib/mentoring/access";
import { actorName } from "./http";
import { FeeError, feeRefs, todayIst } from "./server";
import { instalmentStates, releaseState } from "./rules";
import { checkPermissionInput, currentPermission, paidPartsChangeError, defaultAmount, feeStanding, newPermissionBlocked, overdueWithPermission, permissionState, reasonLabel, type FeeStanding } from "./permission";

// Server side of fee payment permissions (types/fees.ts FeePermission, rules in ./permission.ts).
// Who: the HOD (students their department rules let them manage - the mentoring check), the College Office,
// Principal and VP (the whole college; a College Admin is the Principal). Each write is one transaction that reads
// the student's fee account and their permissions, so two people can't give two running permissions at once.

type Db = Firestore;
export const PERMISSION_ROLES = ["HOD", "COLLEGE_OFFICE", "PRINCIPAL", "VICE_PRINCIPAL"] as const;
const ROLE_NAME: Record<string, string> = { HOD: "HOD", COLLEGE_OFFICE: "College Office", PRINCIPAL: "Principal", VICE_PRINCIPAL: "Vice Principal" };

export async function requirePermissionStaff(db: Db) {
  const session = await requireRole(...PERMISSION_ROLES);
  if (!session.collegeId) throw new Error("NO_COLLEGE_CONTEXT");
  const collegeId = session.collegeId;
  const byName = await actorName(db, { ...session, collegeId });
  // "Is this student mine": always true for the college-wide roles; the HOD's department rules otherwise.
  let hod: Promise<Awaited<ReturnType<typeof loadHodStudentScope>>> | null = null;
  const memo = new Map<string, Promise<boolean>>();
  const canManage = async (a: Pick<StudentFeeAccount, "department" | "year" | "courseId">) => {
    if (session.role !== "HOD") return true;
    hod ??= loadHodStudentScope(db, collegeId, session.uid);
    const k = `${a.department}|${a.year ?? ""}|${a.courseId}`;
    if (!memo.has(k)) memo.set(k, hod.then((h) => h.canManage({ department: a.department, year: a.year ?? undefined, courseId: a.courseId } as never)));
    return memo.get(k)!;
  };
  const roleName = session.realRole === "COLLEGE_ADMIN" ? "College Admin" : ROLE_NAME[session.role] ?? session.role;
  return { ...session, collegeId, byName, roleName, canManage };
}
type Staff = Awaited<ReturnType<typeof requirePermissionStaff>>;

const refs = (db: Db, c: string) => ({ ...feeRefs(db, c), permissions: db.collection("colleges").doc(c).collection("feePermissions") });

async function permissionsOfAccount(db: Db, c: string, accountId: string, tx?: FirebaseFirestore.Transaction): Promise<FeePermission[]> {
  const q = refs(db, c).permissions.where("accountId", "==", accountId);
  const snap = tx ? await tx.get(q) : await q.get();
  return snap.docs.map((d) => d.data() as FeePermission);
}

/** One account's current permission (newest not cancelled / replaced), or null. */
export async function currentPermissionOf(db: Db, c: string, accountId: string): Promise<FeePermission | null> {
  return currentPermission(await permissionsOfAccount(db, c, accountId));
}

/** Every account's current permission (newest not cancelled / replaced), for lists that judge overdue. */
export async function currentPermissionsByAccount(db: Db, c: string, academicYear?: string): Promise<Map<string, FeePermission>> {
  let q: FirebaseFirestore.Query = refs(db, c).permissions;
  if (academicYear) q = q.where("academicYear", "==", academicYear);
  const by = new Map<string, FeePermission[]>();
  for (const d of (await q.get()).docs) {
    const p = d.data() as FeePermission;
    by.set(p.accountId, [...(by.get(p.accountId) ?? []), p]);
  }
  const out = new Map<string, FeePermission>();
  for (const [id, list] of by) { const p = currentPermission(list); if (p) out.set(id, p); }
  return out;
}

/** The account as the permission screens show it: money, instalments and the current permission with its state. */
export function accountView(a: StudentFeeAccount, p: FeePermission | null, today: string) {
  const o = overdueWithPermission(a, p, today);
  return {
    accountId: a.id, academicYear: a.academicYear, studentId: a.studentId, rollNumber: a.rollNumber, name: a.name, department: a.department,
    section: a.section, courseName: a.courseName, year: a.year ?? null, category: a.category, funding: a.funding,
    studentShare: a.studentShare, paid: a.paid, balance: a.balance, overdue: o.overdue, baseOverdue: o.baseOverdue,
    instalments: instalmentStates(a, today).map((x) => ({ no: x.no, label: x.label, dueDate: x.dueDate, amount: x.amount, paid: x.paid, due: x.due, overdue: x.overdue })),
    suggested: defaultAmount(a, today),
    permission: p ? permissionView(p, a, today) : null,
    // FR: the government's part is not "paid" by the student - its release status (rules.ts releaseState).
    release: a.category === "A" ? releaseState(a) : null,
  };
}

export function permissionView(p: FeePermission, a: Pick<StudentFeeAccount, "paid" | "balance"> | null, today: string) {
  const s = permissionState(p, a ?? { paid: p.paidAtGrant }, today);
  return { ...p, reasonLabel: reasonLabel(p.reason, p.reasonText), state: s, balance: a?.balance ?? null };
}

/** Find students to give a permission to: Regd. No (start) or Student Mobile No. Newest academic year first. */
export async function findAccounts(db: Db, staff: Staff, qRaw: string) {
  const q = qRaw.trim().toUpperCase();
  if (q.length < 3) throw new FeeError("Enter at least 3 characters of the Regd. No, or the Student Mobile No.");
  const r = refs(db, staff.collegeId);
  const mobile = q.replace(/\D/g, "").slice(-10);
  let accounts: StudentFeeAccount[];
  if (/^\d{10}$/.test(mobile) && /^[\d\s+-]+$/.test(q)) {
    const students = await r.college.collection("students").where("mobileNo", "==", mobile).limit(5).get();
    const ids = students.docs.map((d) => d.id);
    accounts = ids.length ? (await r.accounts.where("studentId", "in", ids).get()).docs.map((d) => d.data() as StudentFeeAccount) : [];
  } else {
    accounts = (await r.accounts.where("rollNumber", ">=", q).where("rollNumber", "<", `${q}`).limit(40).get()).docs.map((d) => d.data() as StudentFeeAccount);
  }
  const today = todayIst();
  const mine: StudentFeeAccount[] = [];
  for (const a of accounts) if (await staff.canManage(a)) mine.push(a);
  const perms = await Promise.all(mine.map((a) => permissionsOfAccount(db, staff.collegeId, a.id)));
  return mine
    .map((a, i) => accountView(a, currentPermission(perms[i]), today))
    .sort((x, y) => compareRollNumbers(x.rollNumber, y.rollNumber) || y.academicYear.localeCompare(x.academicYear))
    .slice(0, 20);
}

/** The academic year a date falls in ("2026-27"; a year starts in June). */
const academicYearOf = (today: string) => {
  const y = Number(today.slice(0, 4)), start = Number(today.slice(5, 7)) >= 6 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
};

/** The caller's students with a fee account in an academic year (HOD: their departments' / managed years' students),
 *  each with its balance, overdue and current permission - the Students tab of Fee Permissions. `years` = the
 *  academic years that have fee accounts (newest first); the default is the current one, else the newest. */
export async function listStudentAccounts(db: Db, staff: Staff, yearRaw?: string | null) {
  const r = refs(db, staff.collegeId);
  const today = todayIst();
  const now = academicYearOf(today);
  const prev = academicYearOf(`${Number(today.slice(0, 4)) - 1}${today.slice(4)}`);
  // Years with a fee structure, plus this year / last year when accounts exist (imported accounts have no structure).
  const set = new Set((await r.structures.select("academicYear").get()).docs.map((d) => String(d.get("academicYear") ?? "")).filter(Boolean));
  for (const y of [now, prev]) if (!set.has(y) && !(await r.accounts.where("academicYear", "==", y).limit(1).get()).empty) set.add(y);
  const years = [...set].sort().reverse();
  const academicYear = yearRaw && years.includes(yearRaw) ? yearRaw : years.includes(now) ? now : years.find((y) => y <= now) ?? years[0] ?? "";
  if (!academicYear) return { today, academicYear, years, rows: [] };
  const all = (await r.accounts.where("academicYear", "==", academicYear).get()).docs.map((d) => d.data() as StudentFeeAccount);
  const mine: StudentFeeAccount[] = [];
  for (const a of all) if (await staff.canManage(a)) mine.push(a);
  const perms = await currentPermissionsByAccount(db, staff.collegeId, academicYear);
  const rows = mine
    .map((a) => accountView(a, perms.get(a.id) ?? null, today))
    .sort((x, y) => x.department.localeCompare(y.department) || compareStudentsBySectionThenRoll(x, y));
  return { today, academicYear, years, rows };
}

/** Permissions the caller may see (HOD: their students), newest first, each with its state. */
export async function listPermissions(db: Db, staff: Staff) {
  const r = refs(db, staff.collegeId);
  const all = (await r.permissions.orderBy("createdAt", "desc").limit(2000).get()).docs.map((d) => d.data() as FeePermission);
  const mine: FeePermission[] = [];
  for (const p of all) if (await staff.canManage(p)) mine.push(p);
  const ids = [...new Set(mine.map((p) => p.accountId))];
  const accounts = new Map<string, StudentFeeAccount>();
  for (let i = 0; i < ids.length; i += 300) {
    const snaps = await db.getAll(...ids.slice(i, i + 300).map((id) => r.accounts.doc(id)));
    for (const s of snaps) if (s.exists) accounts.set(s.id, s.data() as StudentFeeAccount);
  }
  const today = todayIst();
  return { today, rows: mine.map((p) => permissionView(p, accounts.get(p.accountId) ?? null, today)) };
}

const istDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(iso));
const partsText = (p: Pick<FeePermission, "parts">) => p.parts.map((x) => `Rs. ${x.amount} by ${x.date.split("-").reverse().join("/")}`).join(", ");

export async function grantPermission(db: Db, staff: Staff, body: Record<string, unknown>): Promise<FeePermission> {
  const accountId = typeof body.accountId === "string" ? body.accountId : "";
  if (!accountId) throw new FeeError("Select a student.");
  const r = refs(db, staff.collegeId);
  const today = todayIst();
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(r.accounts.doc(accountId));
    if (!snap.exists) throw new FeeError("Fee account not found. It may have been deleted.", 404);
    const a = snap.data() as StudentFeeAccount;
    if (!(await staff.canManage(a))) throw new FeeError("This student is not in your departments.", 403);
    const checked = checkPermissionInput(body, { today, balance: a.balance, academicYear: a.academicYear, extendAmount: defaultAmount(a, today) });
    if ("error" in checked) throw new FeeError(checked.error);
    const existing = currentPermission(await permissionsOfAccount(db, staff.collegeId, accountId, tx));
    const blocked = newPermissionBlocked(existing, a, today);
    if (blocked) throw new FeeError(blocked, 409);
    const at = new Date().toISOString();
    if (existing) {
      tx.update(r.permissions.doc(existing.id), {
        closed: { kind: "REPLACED", at, byName: staff.byName, reason: "A new permission was given" }, rev: existing.rev + 1, updatedAt: at, updatedByName: staff.byName,
        history: [...existing.history, { at, byName: staff.byName, action: "REPLACED" }].slice(-30),
      });
    }
    const ref = r.permissions.doc();
    const { input } = checked;
    const p: FeePermission = {
      id: ref.id, accountId, academicYear: a.academicYear, studentId: a.studentId, studentUid: a.studentUid ?? null, rollNumber: a.rollNumber,
      name: a.name, department: a.department, section: a.section, courseId: a.courseId, courseName: a.courseName, year: a.year ?? null,
      kind: input.kind, parts: input.parts, amount: input.amount, reason: input.reason, ...(input.reasonText ? { reasonText: input.reasonText } : {}),
      paidAtGrant: a.paid, overdueAtGrant: overdueWithPermission(a, null, today).overdue, balanceAtGrant: a.balance,
      grantedBy: { uid: staff.uid, name: staff.byName, role: staff.roleName }, closed: null, rev: 1,
      createdAt: at, updatedAt: at, updatedByName: staff.byName,
      history: [{ at, byName: `${staff.byName} (${staff.roleName})`, action: "GIVEN", detail: partsText(input) }],
    };
    tx.set(ref, p);
    return p;
  });
}

/** CHANGE (parts / reason) or CANCEL (reason) a permission that is still open. */
export async function updatePermission(db: Db, staff: Staff, id: string, body: Record<string, unknown>): Promise<FeePermission> {
  const r = refs(db, staff.collegeId);
  const today = todayIst();
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(r.permissions.doc(id));
    if (!snap.exists) throw new FeeError("Fee permission not found. It may have been deleted.", 404);
    const p = snap.data() as FeePermission;
    if (!(await staff.canManage(p))) throw new FeeError("This student is not in your departments.", 403);
    if (body.rev !== p.rev) throw new FeeError("Someone else changed this permission. Reload and try again.", 409);
    const aSnap = await tx.get(r.accounts.doc(p.accountId));
    const a = aSnap.exists ? (aSnap.data() as StudentFeeAccount) : null;
    const s = permissionState(p, a ?? { paid: p.paidAtGrant }, today);
    if (p.closed) throw new FeeError("This permission is closed.", 409);
    if (s.status === "COMPLETED") throw new FeeError("This permission is already paid in full.", 409);
    const at = new Date().toISOString();
    const who = `${staff.byName} (${staff.roleName})`;
    if (body.action === "CANCEL") {
      const reason = typeof body.reason === "string" ? body.reason.trim() : "";
      if (!reason) throw new FeeError("Enter the reason for cancelling.");
      const next: FeePermission = { ...p, closed: { kind: "CANCELLED", at, byName: staff.byName, reason: reason.slice(0, 300) }, rev: p.rev + 1, updatedAt: at, updatedByName: staff.byName, history: [...p.history, { at, byName: who, action: "CANCELLED", detail: reason.slice(0, 300) }].slice(-30) };
      tx.set(snap.ref, next);
      return next;
    }
    if (body.action !== "CHANGE") throw new FeeError("Select what to do.");
    if (!a) throw new FeeError("Fee account not found. It may have been deleted.", 404);
    // A part already paid may keep its past date: dates are checked from the day the permission was given. What
    // is owed under it may grow up to the account's balance (plus what was already paid towards it).
    // The type stays as given (cancel and give a new one to switch); an Extend Date keeps its amount - only the date moves.
    if (body.kind !== p.kind) throw new FeeError("The permission type can't change. Cancel it and give a new one.", 409);
    const checked = checkPermissionInput(body, { today: istDay(p.createdAt), balance: a.balance + s.paidTowards, academicYear: p.academicYear, ...(p.kind === "EXTEND" ? { extendAmount: p.amount } : {}) });
    if ("error" in checked) throw new FeeError(checked.error);
    const { input } = checked;
    if (input.amount < s.paidTowards) throw new FeeError(`Rs. ${s.paidTowards} is already paid towards this permission - the amount can't be less.`);
    const lockedError = paidPartsChangeError(p, input, s.paidTowards);
    if (lockedError) throw new FeeError(lockedError, 409);
    const open = input.parts.reduce((acc, part) => { acc.cum += part.amount; if (acc.cum > s.paidTowards && part.date < today) acc.bad = true; return acc; }, { cum: 0, bad: false });
    if (open.bad) throw new FeeError("A part not yet paid can't have a date before today.");
    const next: FeePermission = {
      ...p, kind: input.kind, parts: input.parts, amount: input.amount, reason: input.reason, reasonText: input.reasonText ?? "",
      rev: p.rev + 1, updatedAt: at, updatedByName: staff.byName,
      history: [...p.history, { at, byName: who, action: "CHANGED", detail: `${partsText(p)} -> ${partsText(input)}` }].slice(-30),
    };
    tx.set(snap.ref, next);
    return next;
  });
}

export const describeParts = partsText;

/**
 * A student's fee standing (CLEAR / PERMITTED / DUES) over their fee accounts, for checks such as exams and hall
 * tickets: DUES when any account has overdue not covered by a permission; PERMITTED when a permission holds some
 * back; CLEAR otherwise (or no fee raised).
 */
export async function feeStandingOf(db: Db, collegeId: string, studentId: string): Promise<FeeStanding> {
  const r = refs(db, collegeId);
  const accounts = (await r.accounts.where("studentId", "==", studentId).get()).docs.map((d) => d.data() as StudentFeeAccount);
  if (!accounts.length) return feeStanding(null, null, todayIst());
  const today = todayIst();
  const standings = await Promise.all(accounts.map(async (a) => feeStanding(a, currentPermission(await permissionsOfAccount(db, collegeId, a.id)), today)));
  const dues = standings.filter((s) => s.state === "DUES");
  if (dues.length) { const overdue = dues.reduce((n, s) => n + s.overdue, 0); return { state: "DUES", overdue, label: `Fee dues pending (Rs. ${overdue})` }; }
  return standings.find((s) => s.state === "PERMITTED") ?? standings[0];
}
