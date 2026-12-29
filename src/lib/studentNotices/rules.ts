import { personMatches } from "@/lib/officialDocuments/recipients";
import type { RecipientSpec } from "@/types/officialDocument";

// Circulars and notices on a student's bell and menu badge. Pure rules; reads are in server.ts.

/** Only something published in the last 30 days counts as unread, so the first visit is not a wall of old notices. */
export const UNREAD_WINDOW_DAYS = 30;
export const MAX_FEED_ITEMS = 50;

export type NoticeSource = "doc" | "exam";
/** "doc:<officialDocuments id>" | "exam:<examCirculars id>": one key per published notice, so it can only appear once. */
export const noticeKey = (source: NoticeSource, id: string) => `${source}:${id}`;
export const noticeHref = (source: NoticeSource, id: string) => (source === "doc" ? `/documents/${id}` : `/documents/exam/${id}`);

/** The student's own fields a notice is targeted by. */
export interface StudentTarget { year?: number; department?: string; secondaryDepartment?: string; course?: string; hosteller?: boolean }

export interface ExamTarget { kind?: string; courseName?: string; semester?: number | null }
const norm = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Exam Cell: an uploaded file names no class, so it is for every student. A typed notice names a course and a semester:
 * the students of that course in that semester's year of study (two semesters a year, as semLabel).
 */
export function examMatches(c: ExamTarget, s: StudentTarget): boolean {
  if (c.kind !== "NOTICE") return true;
  return norm(c.courseName) !== "" && norm(c.courseName) === norm(s.course) && Math.ceil(Number(c.semester) / 2) === Number(s.year);
}

export function docMatches(d: { to: RecipientSpec; copyTo: RecipientSpec }, s: StudentTarget): boolean {
  return [d.to, d.copyTo].some((spec) => !!spec && personMatches(spec, { role: "STUDENT", kind: "STUDENT", student: s }));
}

/** What the browser gets. */
export interface StudentNotice {
  key: string;
  title: string;
  message: string;
  link: string;
  /** ISO. */
  publishedAt: string;
  read: boolean;
}
