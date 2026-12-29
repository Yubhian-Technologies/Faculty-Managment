import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { expireSharedTags, sharedCached } from "@/lib/cache/sharedCache";
import { kindName, type DocumentKind, type RecipientSpec } from "@/types/officialDocument";
import type { ExamCircularFileType, ExamCircularKind } from "@/types/examCirculars";
import {
  docMatches, examMatches, MAX_FEED_ITEMS, noticeHref, noticeKey, UNREAD_WINDOW_DAYS, type StudentNotice, type StudentTarget,
} from "./rules";

// The student's circulars and notices, worked out when read: nothing is written per student when one is published.
//   - What was published is the same for the whole college: read once per 5 minutes for every server instance together, and
//     expired at once by a publish / withdraw / Exam Cell change (forgetStudentNotices).
//   - Per student: their record (whom it is for) and `noticeReads/{uid}` { ids } (what they opened) - 2 reads, or none when the
//     college has published nothing lately. Marking read is one write and no read.

const TTL_MS = 5 * 60_000;
const tagOf = (collegeId: string) => `studentNotices:${collegeId}`;
const collegeOf = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId);
export const forgetStudentNotices = (collegeId: string) => expireSharedTags([tagOf(collegeId)]);

const iso = (v: unknown): string => {
  const d = (v as { toDate?: () => Date } | null)?.toDate?.() ?? (v instanceof Date ? v : typeof v === "string" ? new Date(v) : null);
  return d && !Number.isNaN(d.getTime()) ? d.toISOString() : "";
};
const windowStart = (now: Date) => new Date(now.getTime() - UNREAD_WINDOW_DAYS * 86_400_000);

interface RecentDoc { id: string; label: string; title: string; refNo: string; from: string; to: RecipientSpec; copyTo: RecipientSpec; publishedAt: string }

// localMs 0: only the shared copy is used, so a publish shows on the next request of any instance.
function recentDocuments(db: Firestore, collegeId: string): Promise<RecentDoc[]> {
  return sharedCached(`studentNoticeDocs|${collegeId}`, TTL_MS, async () => {
    // One range on one field needs no composite index; a withdrawn document keeps its publishedAt and is dropped here.
    const snap = await collegeOf(db, collegeId).collection("officialDocuments").where("publishedAt", ">=", windowStart(new Date()))
      .select("status", "kind", "kindLabel", "title", "refNo", "signatory", "to", "copyTo", "publishedAt").get();
    return snap.docs.filter((d) => d.get("status") === "PUBLISHED").map((d) => {
      const x = d.data() as { kind: DocumentKind; kindLabel?: string; title?: string; refNo?: string; signatory?: { designation?: string }; to: RecipientSpec; copyTo: RecipientSpec; publishedAt: unknown };
      return { id: d.id, label: kindName(x), title: x.title ?? "", refNo: x.refNo ?? "", from: x.signatory?.designation || "Office", to: x.to, copyTo: x.copyTo, publishedAt: iso(x.publishedAt) };
    });
  }, [tagOf(collegeId)], { localMs: 0 });
}

export interface StudentExamCircular {
  id: string; kind: ExamCircularKind; title: string; courseName: string; semester: number | null; noticeDate: string; body: string;
  fileUrl: string; fileName: string; fileType: ExamCircularFileType | ""; publishedAt: string;
}

/** Every Exam Cell circular shared with students (`forStudents`; ones saved before that flag stay with the Exam Cell), newest first. */
function sharedExamCirculars(db: Firestore, collegeId: string): Promise<StudentExamCircular[]> {
  return sharedCached(`studentNoticeExam|${collegeId}`, TTL_MS, async () => {
    const snap = await collegeOf(db, collegeId).collection("examCirculars").where("forStudents", "==", true)
      .select("kind", "title", "courseName", "semester", "noticeDate", "body", "fileUrl", "fileName", "fileType", "createdAt").get();
    return snap.docs.map((d) => {
      const x = d.data() as Partial<StudentExamCircular> & { createdAt?: unknown };
      return {
        id: d.id, kind: x.kind ?? "FILE", title: x.title ?? "", courseName: x.courseName ?? "", semester: x.semester ?? null, noticeDate: x.noticeDate ?? "",
        body: x.body ?? "", fileUrl: x.fileUrl ?? "", fileName: x.fileName ?? "", fileType: x.fileType ?? "", publishedAt: iso(x.createdAt),
      };
    }).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  }, [tagOf(collegeId)], { localMs: 0 });
}

async function targetOf(db: Firestore, collegeId: string, uid: string): Promise<StudentTarget | null> {
  const snap = await collegeOf(db, collegeId).collection("students").where("uid", "==", uid)
    .select("year", "department", "secondaryDepartment", "course", "hosteller").limit(1).get();
  return (snap.docs[0]?.data() as StudentTarget | undefined) ?? null;
}

const readsRef = (db: Firestore, collegeId: string, uid: string) => collegeOf(db, collegeId).collection("noticeReads").doc(uid);

async function recentOf(db: Firestore, collegeId: string) {
  const since = windowStart(new Date()).toISOString();
  const [docs, exam] = await Promise.all([recentDocuments(db, collegeId), sharedExamCirculars(db, collegeId)]);
  return { docs: docs.filter((d) => d.publishedAt >= since), exam: exam.filter((c) => c.publishedAt >= since) };
}

/** The last 30 days' circulars and notices addressed to this student, newest first, each marked read or not. */
export async function studentNotices(db: Firestore, collegeId: string, uid: string): Promise<StudentNotice[]> {
  const recent = await recentOf(db, collegeId);
  if (recent.docs.length === 0 && recent.exam.length === 0) return [];
  const me = await targetOf(db, collegeId, uid);
  if (!me) return [];
  const mine = [
    ...recent.docs.filter((d) => docMatches(d, me)).map((d) => ({
      key: noticeKey("doc", d.id), title: `${d.label}: ${d.title}`, message: [d.refNo, d.from].filter(Boolean).join(" - "), link: noticeHref("doc", d.id), publishedAt: d.publishedAt,
    })),
    ...recent.exam.filter((c) => examMatches(c, me)).map((c) => ({
      key: noticeKey("exam", c.id), title: `${c.kind === "NOTICE" ? "Exam Notice" : "Exam Circular"}: ${c.title}`, message: "Exam Cell", link: noticeHref("exam", c.id), publishedAt: c.publishedAt,
    })),
  ].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, MAX_FEED_ITEMS);
  if (mine.length === 0) return [];
  const state = await readsRef(db, collegeId, uid).get();
  const read = new Set((state.data() as { ids?: string[] } | undefined)?.ids ?? []);
  return mine.map((n) => ({ ...n, read: read.has(n.key) }));
}

/** Remembers what the student opened. Only keys of notices published lately are kept; anything else writes nothing. */
export async function markNoticesRead(db: Firestore, collegeId: string, uid: string, keys: string[]): Promise<number> {
  const recent = await recentOf(db, collegeId);
  const known = new Set([...recent.docs.map((d) => noticeKey("doc", d.id)), ...recent.exam.map((c) => noticeKey("exam", c.id))]);
  const ids = [...new Set(keys)].filter((k) => known.has(k));
  if (ids.length > 0) await readsRef(db, collegeId, uid).set({ ids: FieldValue.arrayUnion(...ids), updatedAt: new Date() }, { merge: true });
  return ids.length;
}

/** The Exam Cell circulars for this student (`target` when the caller already read the student). */
export async function examCircularsFor(db: Firestore, collegeId: string, who: { uid: string } | { target: StudentTarget | undefined }): Promise<StudentExamCircular[]> {
  const all = await sharedExamCirculars(db, collegeId);
  if (all.length === 0) return [];
  const me = "uid" in who ? await targetOf(db, collegeId, who.uid) : who.target;
  return me ? all.filter((c) => examMatches(c, me)) : [];
}
