import { loadSectionBroughtForward, withBfTotals } from "@/lib/studentAttendance/broughtForward";
import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { scopedSections, type ScopedSection } from "@/lib/dashboard/hodDashboardServer";
import { facultyMobileNo } from "@/lib/faculty/mobileNo";
import { loadEffectiveTiming, matchesCurrentSemester, resolveCurrentSemester, SEMESTERS_ENDED } from "@/lib/college/semester";
import { loadAcademicYearConfig, sessionInAcademicYear, windowForAcademicYear } from "@/lib/studentAttendance/academicYearWindow";
import { fetchSectionStudents } from "@/lib/students/sectionRoster";
import { effectiveJoiningDate } from "@/lib/studentAttendance/joiningDate";
import { indexDashSessions, studentFigures, type DashSession } from "@/lib/studentAttendance/dashboard";
import { midMarksSheetsCol } from "@/lib/midMarks/server";
import { toDate } from "@/lib/utils";
import { getMessage, retryMessage, sendTemplate, TreeexError } from "./treeex";
import { recipientNumbers, type ContactFields } from "./rules";
import {
  campaignStatus, canRetry, claimId, countRecipients, fromTreeexStatus, ineligibleReasons, maskNumber,
  midReportVariables, fitMidReportVariables, DEFAULT_MID_REPORT_VARIABLES, FINAL_STATUSES, type CampaignCounts, type CampaignStatus, type Ineligible, type RecipientStatus, type SubjectMark,
} from "./midReport";
import type { MidReportConfig } from "./midReportConfig";
import type { MidMarksSheet } from "@/types/midMarks";
import type { MidTimetable } from "@/types/midTimetable";
import type { StudentAttendanceSession, StudentRecord } from "@/types";

// HOD > WhatsApp Notifications (on demand): the report rows, campaigns, sending one message per student through
// Treeex (POST /v1/messages with template_id + channel_id), status reads and retries. Nothing here runs on a schedule
// except reading the status of campaigns already sent (refreshStatuses, also called by the WhatsApp tick).

type Db = Firestore;
export const campaignsCol = (db: Db, c: string) => db.collection("colleges").doc(c).collection("whatsappCampaigns");
const claimsCol = (db: Db, c: string) => db.collection("colleges").doc(c).collection("whatsappMidReportClaims");
const SKIP_STATUS = new Set(["DISCONTINUED", "DETAINED", "GRADUATED"]);
const chunk = <T,>(list: T[], n: number) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

export class MidReportError extends Error { constructor(message: string, readonly status = 400) { super(message); } }

// ── Options ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface MidReportOptions {
  academicYear: string;
  years: { year: number; sections: { id: string; label: string; department: string }[]; semesters: number[]; currentSemester: number | null }[];
}

/** The HOD's years / sections (their classes only) and each year's semesters, with the current one. */
export async function midReportOptions(db: Db, collegeId: string, hodUid: string): Promise<MidReportOptions> {
  const [{ sections }, cfg] = await Promise.all([scopedSections(db, collegeId, { kind: "hod", uid: hodUid }), loadAcademicYearConfig(db, collegeId)]);
  const byYear = new Map<number, ScopedSection[]>();
  for (const s of sections) byYear.set(s.year, [...(byYear.get(s.year) ?? []), s]);
  const years = await Promise.all([...byYear.entries()].sort((a, b) => a[0] - b[0]).map(async ([year, list]) => {
    const timings = await Promise.all([...new Set(list.map((s) => s.courseId))].map((cid) => loadEffectiveTiming(db, collegeId, cid, year).catch(() => null)));
    const semesters = [...new Set(timings.flatMap((t) => (t?.semesters ?? []).map((x) => x.semester)))].sort((a, b) => a - b);
    const cur = timings.map((t) => resolveCurrentSemester(t, new Date())).find((x) => x != null && x !== SEMESTERS_ENDED) ?? null;
    return { year, sections: list.map((s) => ({ id: s.id, label: s.label, department: s.department })), semesters, currentSemester: cur };
  }));
  return { academicYear: cfg.currentLabel, years };
}

// ── Report rows ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface ReportFilters { academicYear: string; semester: number; year: number; sectionIds: string[]; midNumber: number }
export interface ReportRow {
  studentId: string; name: string; rollNumber: string; section: string; sectionId: string; department: string;
  held: number; attended: number; percent: number | null;
  marks: SubjectMark[]; expectedSubjects: number; publishedSubjects: number;
  maskedNumber: string; eligible: boolean; reasons: Ineligible[]; alreadySentAt: string | null;
  variables: string[];
}

/** One row per student of the picked sections (the HOD's only): attendance, the Mid's marks, number, eligibility, the template's values (the college's order). */
export async function loadReportRows(db: Db, collegeId: string, hodUid: string, f: ReportFilters, keys: readonly string[] = DEFAULT_MID_REPORT_VARIABLES, body = "", today = istDateKey(new Date())):
  Promise<{ rows: ReportRow[]; numbers: Map<string, string> }> {
  const { sections } = await scopedSections(db, collegeId, { kind: "hod", uid: hodUid });
  const mine = sections.filter((s) => s.year === f.year && (f.sectionIds.length === 0 || f.sectionIds.includes(s.id)));
  if (f.sectionIds.some((id) => !sections.some((s) => s.id === id))) throw new MidReportError("A selected section is not in your department.", 403);
  const college = db.collection("colleges").doc(collegeId);
  const cfg = await loadAcademicYearConfig(db, collegeId);
  const window = windowForAcademicYear(f.academicYear || cfg.currentLabel, cfg);
  const timetables = (await college.collection("midTimetables").where("status", "==", "PUBLISHED").where("midNumber", "==", f.midNumber).get()).docs
    .map((d) => d.data() as MidTimetable)
    .filter((t) => t.year === f.year && t.semester === f.semester);
  const rows: ReportRow[] = [];
  const numbers = new Map<string, string>();
  // Values only some colleges' templates use - read only when picked (Super Admin > HOD WhatsApp Notifications).
  const wants = (k: string) => keys.includes(k);
  const [inchargeDocs, hodDoc, collegeDoc, courseDocs] = await Promise.all([
    (wants("classInCharge") || wants("classInChargeMobile")) && mine.length ? db.getAll(...mine.map((x) => college.collection("sections").doc(x.id))) : Promise.resolve([]),
    wants("hodName") ? college.collection("users").doc(hodUid).get() : null,
    wants("collegeName") ? college.get() : null,
    wants("classSection") && mine.length ? db.getAll(...[...new Set(mine.map((x) => x.courseId).filter(Boolean))].map((id) => college.collection("courses").doc(id))) : Promise.resolve([]),
  ]);
  const courseNameOf = new Map(courseDocs.map((d) => [d.id, String(d.get("name") ?? "")]));
  const inchargeOf = new Map(inchargeDocs.map((d) => [d.id, String(d.get("facultyInchargeName") ?? "")]));
  const hodName = String(hodDoc?.get("name") ?? "");
  // Mobiles of the class in-charges (Section.facultyInchargeUid = their login) and the sending HOD: the faculty
  // record's Mobile No, else the login's phone (facultyMobileNo).
  const mobileOf = new Map<string, string>();
  if (wants("classInChargeMobile") || wants("hodMobile")) {
    const uids = [...new Set([
      ...(wants("hodMobile") ? [hodUid] : []),
      ...(wants("classInChargeMobile") ? inchargeDocs.map((d) => String(d.get("facultyInchargeUid") ?? "")) : []),
    ].filter(Boolean))];
    for (const group of chunk(uids, 30)) {
      const [fac, logins] = await Promise.all([
        college.collection("facultyMembers").where("userUid", "in", group).get(),
        db.getAll(...group.map((u) => college.collection("users").doc(u))),
      ]);
      for (const d of logins) { const m = facultyMobileNo(d.data() as never); if (m) mobileOf.set(d.id, m); }
      for (const d of fac.docs) { const m = facultyMobileNo(d.data() as never); if (m) mobileOf.set(String(d.get("userUid")), m); }
    }
  }
  const inchargeUidOf = new Map(inchargeDocs.map((d) => [d.id, String(d.get("facultyInchargeUid") ?? "")]));
  const collegeName = String(collegeDoc?.get("name") ?? "");

  for (const group of chunk(mine, 6)) {
    await Promise.all(group.map(async (sec) => {
      const timing = await loadEffectiveTiming(db, collegeId, sec.courseId, sec.year).catch(() => null);
      const semDates = timing?.semesters?.find((x) => x.semester === f.semester);
      const startRaw = semDates?.startDate ? toDate(semDates.startDate) : null;
      const endRaw = semDates?.endDate ? toDate(semDates.endDate) : null;
      const from = startRaw ? istDateKey(startRaw) : window?.from ?? today;
      const to = endRaw && istDateKey(endRaw) < today ? istDateKey(endRaw) : today;

      const [snap, roster, sheetSnap] = await Promise.all([
        college.collection("studentAttendance").where("sectionId", "==", sec.id).where("status", "==", "SUBMITTED")
          .where("date", ">=", from).where("date", "<=", to)
          .select("date", "periodNumber", "subjectId", "subjectName", "entries", "semester", "academicYear").get(),
        fetchSectionStudents(college, { department: sec.department, sectionName: sec.name, year: sec.year, courseId: sec.courseId }),
        midMarksSheetsCol(db, collegeId).where("courseId", "==", sec.courseId).where("sectionName", "==", sec.name).get(),
      ]);
      const sessions: DashSession[] = snap.docs.map((d) => d.data() as StudentAttendanceSession)
        .filter((r) => matchesCurrentSemester(r.semester, f.semester) && sessionInAcademicYear(r, window ?? null))
        .map((r) => ({ sectionId: sec.id, date: r.date, periodNumber: r.periodNumber, subjectId: r.subjectId, subjectName: r.subjectName, entries: (r.entries ?? []).map((e) => ({ studentId: e.studentId, status: e.status ?? null })) }));
      const indexed = indexDashSessions(sessions);

      // The Mid's sheets of this class, and the subjects the Mid covered (the branch's published Mid timetable).
      const sheets = sheetSnap.docs.map((d) => d.data() as MidMarksSheet)
        .filter((s) => s.midNumber === f.midNumber && s.department === sec.department && (s.year == null || s.year === sec.year) && (s.semester == null || s.semester === f.semester));
      const tt = timetables.find((t) => t.branch === sec.department && (t.courseIds ?? []).includes(sec.courseId));
      const expected = new Set(tt ? tt.slots.map((x) => x.subjectId).filter(Boolean) : sheets.map((s) => s.subjectId));
      const frozen = sheets.filter((s) => s.status === "FROZEN" && expected.has(s.subjectId));
      const publishedSubjects = new Set(frozen.map((s) => s.subjectId)).size;

      const claimIds = roster.map((st) => claimId(st.id, f.academicYear, f.semester, f.midNumber));
      const claimDocs = claimIds.length ? await db.getAll(...claimIds.map((id) => claimsCol(db, collegeId).doc(id))) : [];
      const claimed = new Map(claimDocs.filter((d) => d.exists).map((d) => [String(d.get("studentId")), String(d.get("at") ?? "")]));
      // A message that failed for good (too long, number not on WhatsApp ...) never counts as sent: the HOD can send it again.
      const held = claimDocs.filter((d) => d.exists && d.get("campaignId"));
      const recs = held.length ? await db.getAll(...held.map((d) => campaignsCol(db, collegeId).doc(String(d.get("campaignId"))).collection("recipients").doc(String(d.get("studentId"))))) : [];
      for (const r of recs) if (r.exists && failedForGood(r.data() as Recipient)) claimed.delete(r.id);

      const bfSec = await loadSectionBroughtForward(db, collegeId, sec.id);
      for (const st of roster as (StudentRecord & { id: string })[]) {
        if (SKIP_STATUS.has(String(st.status))) continue;
        const fig = withBfTotals(studentFigures(indexed, st.id, from, to, effectiveJoiningDate(st)), bfSec.get(st.id), { from, to });
        const marks: SubjectMark[] = frozen
          .map((s): SubjectMark | null => { const e = s.entries.find((x) => x.studentId === st.id); return e ? { name: s.subjectName, code: s.subjectCode, total: e.absent ? null : e.total ?? null, outOf: s.sheet.paperMax, absent: !!e.absent } : null; })
          .filter((m): m is SubjectMark => !!m)
          .sort((a, b) => (a.code ?? a.name).localeCompare(b.code ?? b.name));
        const to164 = recipientNumbers(st as ContactFields, "PARENT")[0] ?? null;
        const alreadySentAt = claimed.get(st.id) ?? null;
        const reasons = ineligibleReasons({ to: to164, expectedSubjects: expected.size, publishedSubjects, hasMarks: marks.length > 0, alreadySent: !!alreadySentAt, held: fig.held });
        if (to164) numbers.set(st.id, to164);
        rows.push({
          studentId: st.id, name: st.name, rollNumber: st.rollNumber ?? "", section: sec.name, sectionId: sec.id, department: sec.department,
          held: fig.held, attended: fig.attended, percent: fig.pct ?? null,
          marks, expectedSubjects: expected.size, publishedSubjects,
          maskedNumber: maskNumber(to164), eligible: reasons.length === 0, reasons, alreadySentAt,
          variables: fitMidReportVariables(body, keys, midReportVariables({ studentName: st.name, rollNumber: st.rollNumber ?? "", reportDate: today, held: fig.held, attended: fig.attended, percent: fig.pct ?? null, midNumber: f.midNumber, marks,
            classInCharge: inchargeOf.get(sec.id) ?? "", classInChargeMobile: mobileOf.get(inchargeUidOf.get(sec.id) ?? "") ?? "", hodName, hodMobile: mobileOf.get(hodUid) ?? "", section: sec.label, sectionName: sec.name, courseName: courseNameOf.get(sec.courseId) ?? "", branch: sec.department, year: sec.year, semester: f.semester, academicYear: f.academicYear, collegeName }, keys), marks),
        });
      }
    }));
  }
  rows.sort((a, b) => a.section.localeCompare(b.section, undefined, { numeric: true }) || a.rollNumber.localeCompare(b.rollNumber));
  return { rows, numbers };
}

// ── Campaigns ───────────────────────────────────────────────────────────────────────────────────────────────────

export interface Campaign {
  /** The college's template + channel at the time of sending (a later change in Settings never alters it). */
  id: string; templateId: string; templateName: string; channelId: string; languageCode: string;
  /** The message text shown to the HOD (header / approved body / footer) as it was at the time of sending. */
  message: { header: string; body: string; footer: string };
  academicYear: string; semester: number; year: number; sectionIds: string[]; sectionLabels: string[]; midNumber: number;
  counts: CampaignCounts; status: CampaignStatus; open: boolean; anySent: boolean;
  initiatedBy: string; initiatedByName: string; initiatedAt: string; updatedAt: string;
  resend?: { reason: string } | null;
}
export interface Recipient {
  studentId: string; name: string; rollNumber: string; section: string; to: string; variables: string[];
  status: RecipientStatus; messageId: string | null; idempotencyKey: string | null; errorCode: string | null; failureReason: string | null;
  isRetryable: boolean | null; retryCount: number; retries: { at: string; byName: string }[];
  submittedAt: string | null; deliveredAt: string | null; readAt: string | null; updatedAt: string;
}

/**
 * The HOD's confirmed send: re-checks every selected student on the server (scope, eligibility, already sent) and,
 * in one transaction, writes the campaign, its recipients (QUEUED) and each student's claim. Returns the campaign id.
 * `resend` = a deliberate "Send Again" for students already sent (reason required, audited) - their claim moves.
 */
export async function createCampaign(db: Db, collegeId: string, actor: { uid: string; name: string }, config: MidReportConfig, f: ReportFilters, studentIds: string[], resend?: { reason: string }) {
  if (!studentIds.length) throw new MidReportError("Select at least one student.");
  if (resend && !resend.reason.trim()) throw new MidReportError("Enter the reason for sending again.");
  const { rows, numbers } = await loadReportRows(db, collegeId, actor.uid, f, config.variables, config.body);
  const byId = new Map(rows.map((r) => [r.studentId, r]));
  const picked = studentIds.map((id) => byId.get(id)).filter((r): r is ReportRow => !!r);
  if (picked.length !== studentIds.length) throw new MidReportError("A selected student is not in your sections. Fetch the reports again.", 403);
  const allowed = (r: ReportRow) => r.reasons.every((x) => x === "ALREADY_SENT" && !!resend);
  const bad = picked.filter((r) => !allowed(r));
  if (bad.length) throw new MidReportError(`${bad.length} selected student(s) are not eligible (${bad.slice(0, 3).map((r) => r.rollNumber).join(", ")}${bad.length > 3 ? " ..." : ""}). Fetch the reports again.`, 409);

  const ref = campaignsCol(db, collegeId).doc();
  const now = new Date().toISOString();
  const sectionLabels = [...new Set(picked.map((r) => r.section))];
  const counts = countRecipients(picked.map(() => "QUEUED" as RecipientStatus));
  const campaign: Campaign = {
    id: ref.id, templateId: config.templateId, templateName: config.templateName, channelId: config.channelId, languageCode: config.languageCode,
    message: { header: config.header, body: config.body, footer: config.footer },
    academicYear: f.academicYear, semester: f.semester, year: f.year, sectionIds: [...new Set(picked.map((r) => r.sectionId))], sectionLabels, midNumber: f.midNumber,
    counts, status: "READY", open: true, anySent: false,
    initiatedBy: actor.uid, initiatedByName: actor.name, initiatedAt: now, updatedAt: now, resend: resend ?? null,
  };
  await db.runTransaction(async (tx) => {
    const claimRefs = picked.map((r) => claimsCol(db, collegeId).doc(claimId(r.studentId, f.academicYear, f.semester, f.midNumber)));
    const claims = await tx.getAll(...claimRefs);
    const held = claims.filter((c) => c.exists && c.get("campaignId"));
    const recs = held.length ? await tx.getAll(...held.map((c) => campaignsCol(db, collegeId).doc(String(c.get("campaignId"))).collection("recipients").doc(String(c.get("studentId"))))) : [];
    const free = new Set(recs.filter((r) => r.exists && failedForGood(r.data() as Recipient)).map((r) => r.id));
    const taken = claims.filter((c) => c.exists && !free.has(String(c.get("studentId"))));
    if (taken.length && !resend) throw new MidReportError(`${taken.length} student(s) were just sent by someone else. Fetch the reports again.`, 409);
    tx.set(ref, campaign);
    picked.forEach((r, i) => {
      const rec: Recipient = {
        studentId: r.studentId, name: r.name, rollNumber: r.rollNumber, section: r.section, to: numbers.get(r.studentId)!, variables: r.variables,
        status: "QUEUED", messageId: null, idempotencyKey: null, errorCode: null, failureReason: null, isRetryable: null, retryCount: 0, retries: [],
        submittedAt: null, deliveredAt: null, readAt: null, updatedAt: now,
      };
      tx.set(ref.collection("recipients").doc(r.studentId), rec);
      tx.set(claimRefs[i], { studentId: r.studentId, campaignId: ref.id, at: now, byUid: actor.uid, byName: actor.name, academicYear: f.academicYear, semester: f.semester, midNumber: f.midNumber, ...(resend ? { resend: resend.reason } : {}) });
    });
  });
  return campaign;
}

/** Failed and can't be retried (a permanent WhatsApp error, or Treeex refused the retry). */
const failedForGood = (r: Recipient) => r.status === "FAILED" && !canRetry(r);

async function recipients(db: Db, collegeId: string, campaignId: string) {
  return (await campaignsCol(db, collegeId).doc(campaignId).collection("recipients").get()).docs.map((d) => d.data() as Recipient);
}

/** Recomputes the campaign's counts and status from its recipients. */
async function rollUp(db: Db, collegeId: string, campaignId: string, extra: Partial<Campaign> = {}) {
  const ref = campaignsCol(db, collegeId).doc(campaignId);
  const [c, list] = await Promise.all([ref.get(), recipients(db, collegeId, campaignId)]);
  const cur = c.data() as Campaign;
  const counts = countRecipients(list.map((r) => r.status));
  const anySent = cur.anySent || extra.anySent === true;
  const status = campaignStatus(counts, anySent);
  const stale = Date.now() - Date.parse(cur.initiatedAt) > 3 * 86_400_000;
  const open = counts.pending > 0 && !stale;
  const next = { ...extra, counts, status, anySent, open, updatedAt: new Date().toISOString() };
  await ref.update(next);
  return { ...cur, ...next };
}

/** Must be the HOD's own campaign. */
export async function ownCampaign(db: Db, collegeId: string, uid: string, campaignId: string): Promise<Campaign> {
  const snap = await campaignsCol(db, collegeId).doc(campaignId).get();
  const c = snap.data() as Campaign | undefined;
  if (!c || c.initiatedBy !== uid) throw new MidReportError("Campaign not found. It may have been deleted.", 404);
  return c;
}

/**
 * Sends the next `n` QUEUED recipients, one message each (POST /v1/messages, template_id + channel_id). The
 * Idempotency-Key is saved on the recipient BEFORE the call: a crash or a repeated call replays the same message
 * (Treeex keeps keys 24 h) instead of sending twice. A network error / timeout leaves the recipient QUEUED with its
 * key, so the next call replays it; a Treeex refusal marks it FAILED with the reason.
 */
// One sender per campaign at a time: two loops (the New Notification page and the campaign's Send, two tabs, a
// double click) once picked the same queued students and Treeex created a second message for each - Treeex does not
// reliably replay an Idempotency-Key sent twice at the same moment. The lease outlives one call (maxDuration 120 s).
const SEND_LEASE_MS = 130_000;

export async function sendNext(db: Db, collegeId: string, campaignId: string, n = 15) {
  const ref = campaignsCol(db, collegeId).doc(campaignId);
  const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const got = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const lease = snap.get("sendLease") as { token: string; until: number } | undefined;
    if (lease && lease.until > Date.now()) return false;
    tx.update(ref, { sendLease: { token, until: Date.now() + SEND_LEASE_MS } });
    return true;
  });
  if (!got) {
    const c = (await ref.get()).data() as Campaign;
    return { sent: 0, failed: 0, deferred: 0, busy: true, remaining: c.counts.queued, campaign: c };
  }
  try {
    return await sendChunk(db, collegeId, campaignId, n);
  } finally {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if ((snap.get("sendLease") as { token?: string } | undefined)?.token === token) tx.update(ref, { sendLease: FieldValue.delete() });
    }).catch(() => undefined);
  }
}

async function sendChunk(db: Db, collegeId: string, campaignId: string, n: number) {
  const ref = campaignsCol(db, collegeId).doc(campaignId);
  const camp = (await ref.get()).data() as Campaign;
  const queued = (await ref.collection("recipients").where("status", "==", "QUEUED").limit(n).get()).docs;
  let sent = 0, failed = 0, deferred = 0;
  for (const d of queued) {
    // Still queued right now (never send a student whose message already went).
    const fresh = await d.ref.get();
    if ((fresh.data() as Recipient | undefined)?.status !== "QUEUED") continue;
    const r = fresh.data() as Recipient;
    const key = r.idempotencyKey ?? `WAMR-${campaignId}-${r.studentId}-${r.retryCount}`;
    if (!r.idempotencyKey) await d.ref.update({ idempotencyKey: key });
    try {
      const res = await sendTemplate({ to: r.to, templateId: camp.templateId, channelId: camp.channelId, languageCode: camp.languageCode || "en", variables: r.variables, idempotencyKey: key });
      await d.ref.update({ status: "SUBMITTED", messageId: res.messageId, submittedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), failureReason: null, errorCode: null });
      sent++;
    } catch (err) {
      if (err instanceof TreeexError) {
        await d.ref.update({ status: "FAILED", errorCode: err.code, failureReason: err.message.slice(0, 300), isRetryable: false, updatedAt: new Date().toISOString() });
        failed++;
        if (err.code === "TREEEX_NOT_CONFIGURED") break;
      } else { deferred++; console.error("[whatsapp/midReport/sendNext] network", campaignId, (err as Error).message); break; }
    }
  }
  const after = await rollUp(db, collegeId, campaignId, { anySent: camp.anySent || sent > 0 });
  return { sent, failed, deferred, busy: false, remaining: after.counts.queued, campaign: after };
}

/** Reads the status of recipients not final yet (GET /v1/messages/{id}) - read only, never sends. */
export async function refreshStatuses(db: Db, collegeId: string, campaignId: string, limit = 60) {
  const ref = campaignsCol(db, collegeId).doc(campaignId);
  const pending = (await ref.collection("recipients").where("status", "in", ["SUBMITTED", "SENT"]).limit(limit).get()).docs;
  let updated = 0;
  for (const d of pending) {
    const r = d.data() as Recipient;
    if (!r.messageId) continue;
    try {
      const m = await getMessage(r.messageId);
      const status = fromTreeexStatus(String(m.status));
      if (status === r.status && status !== "FAILED") continue;
      const now = new Date().toISOString();
      await d.ref.update({
        status, errorCode: m.errorCode, failureReason: m.errorMessage, isRetryable: m.isRetryable, updatedAt: now,
        ...(status === "DELIVERED" && !r.deliveredAt ? { deliveredAt: now } : {}),
        ...(status === "READ" ? { readAt: r.readAt ?? now, deliveredAt: r.deliveredAt ?? now } : {}),
      });
      updated++;
    } catch (err) {
      if (err instanceof TreeexError && err.status === 404) { await d.ref.update({ status: "FAILED", failureReason: "Treeex has no record of this message", isRetryable: false }); updated++; }
      else if (err instanceof TreeexError && err.status === 429) break;
      else console.error("[whatsapp/midReport/refresh]", campaignId, (err as Error).message);
    }
  }
  const after = await rollUp(db, collegeId, campaignId);
  return { updated, campaign: after };
}

/** Re-sends failed messages Treeex may retry (POST /v1/messages/{id}/retry, force false) - never delivered / pending ones. */
export async function retryFailed(db: Db, collegeId: string, campaignId: string, actor: { uid: string; name: string }, studentIds?: string[]) {
  const ref = campaignsCol(db, collegeId).doc(campaignId);
  const failed = (await ref.collection("recipients").where("status", "==", "FAILED").get()).docs
    .filter((d) => (!studentIds || studentIds.includes(d.id)) && canRetry(d.data() as Recipient));
  let retried = 0, refused = 0;
  for (const d of failed) {
    const r = d.data() as Recipient;
    try {
      await retryMessage(r.messageId!);
      await d.ref.update({ status: "SUBMITTED", retryCount: r.retryCount + 1, retries: [...(r.retries ?? []), { at: new Date().toISOString(), byName: actor.name }], failureReason: null, errorCode: null, updatedAt: new Date().toISOString() });
      retried++;
    } catch (err) {
      if (err instanceof TreeexError) {
        refused++;
        await d.ref.update({ isRetryable: false, failureReason: `${r.failureReason ?? ""} (retry refused: ${err.message})`.slice(0, 300) });
        if (err.status === 429) break;
      } else throw err;
    }
  }
  const after = await rollUp(db, collegeId, campaignId, { open: true });
  return { retried, refused, campaign: after };
}

/** Campaigns still being tracked, for the WhatsApp tick: read their status (never sends). */
export async function refreshOpenCampaigns(db: Db, collegeId: string, max = 5) {
  const open = (await campaignsCol(db, collegeId).where("open", "==", true).limit(max).get()).docs;
  for (const d of open) {
    const c = d.data() as Campaign;
    if (c.counts.queued > 0 && c.counts.submitted + c.counts.sent === 0) continue; // nothing sent yet - the HOD sends it
    await refreshStatuses(db, collegeId, d.id, 40).catch((e) => console.error("[whatsapp/midReport/tick]", collegeId, d.id, (e as Error).message));
  }
  return open.length;
}

/** A recipient as the HOD sees it (number masked). */
export const recipientView = (r: Recipient) => ({ ...r, to: maskNumber(r.to), idempotencyKey: undefined, canRetry: canRetry(r), final: FINAL_STATUSES.includes(r.status) });
