import type { DocumentReference, Firestore, Query } from "firebase-admin/firestore";
import { statusCollegeTag } from "@/lib/status/collegeFilter";

// Status page > Data Status: for every kind of data that is brought in by a bulk import (or is the result of one), the live
// number of records in each shown college (VIT, VWU - collegeFilter.ts), with the useful splits (status, type).
// Every number is a COUNT() aggregation (one read per 1,000 index entries, never the documents), so the whole table costs a
// few dozen reads however big the colleges are.

export interface DataRowSpec { label: string; query: (college: DocumentReference) => Query }
export interface DataGroupSpec {
  key: string;
  label: string;
  /** Where the bulk import is run from (menu path), shown beside the data. */
  importedVia: string;
  /** First row is the total; the rest are splits of it. */
  rows: DataRowSpec[];
}

const all = (name: string): DataRowSpec["query"] => (c) => c.collection(name);
const where = (name: string, field: string, value: string | boolean): DataRowSpec["query"] => (c) => c.collection(name).where(field, "==", value);

export const DATA_GROUPS: DataGroupSpec[] = [
  {
    key: "students", label: "Students", importedVia: "College Office > Students > Import",
    rows: [
      { label: "All Students", query: all("students") },
      { label: "Regular", query: where("students", "status", "REGULAR") },
      { label: "Detained", query: where("students", "status", "DETAINED") },
      { label: "Graduated", query: where("students", "status", "GRADUATED") },
      { label: "Discontinued", query: where("students", "status", "DISCONTINUED") },
    ],
  },
  {
    key: "faculty", label: "Faculty", importedVia: "HOD / Principal > Staff Profiles > Import",
    rows: [
      { label: "All Faculty", query: all("facultyMembers") },
      { label: "Active", query: where("facultyMembers", "status", "ACTIVE") },
      { label: "On Leave", query: where("facultyMembers", "status", "ON_LEAVE") },
      { label: "Resigned", query: where("facultyMembers", "status", "RESIGNED") },
      { label: "Retired", query: where("facultyMembers", "status", "RETIRED") },
      { label: "Retainership", query: where("facultyMembers", "status", "RETAINERSHIP") },
      { label: "Type: Regular", query: where("facultyMembers", "employeeCategory", "REGULAR") },
      { label: "Type: Visiting", query: where("facultyMembers", "employeeCategory", "VISITING") },
      { label: "Type: Contract", query: where("facultyMembers", "employeeCategory", "CONTRACT") },
      { label: "Type: Part Time", query: where("facultyMembers", "employeeCategory", "PART_TIME") },
      { label: "Type: Professor of Practice", query: where("facultyMembers", "employeeCategory", "PROFESSOR_OF_PRACTICE") },
      { label: "Type: Assistant Professor of Practice", query: where("facultyMembers", "employeeCategory", "ASST_PROF_OF_PRACTICE") },
    ],
  },
  {
    key: "staff", label: "Supporting Staff", importedVia: "HOD (Technical) / College Office (Non-Technical) > Supporting Staff > Import",
    rows: [
      { label: "All Supporting Staff", query: all("supportingStaff") },
      { label: "Technical", query: where("supportingStaff", "staffCategory", "TECHNICAL") },
      { label: "Non-Technical", query: where("supportingStaff", "staffCategory", "NON_TECHNICAL") },
      { label: "Active", query: where("supportingStaff", "status", "ACTIVE") },
      { label: "Type: Regular", query: where("supportingStaff", "employeeCategory", "REGULAR") },
      { label: "Type: Voucher", query: where("supportingStaff", "employeeCategory", "VOUCHER") },
    ],
  },
  { key: "special", label: "Special Faculty", importedVia: "Special Faculty > Members > Import", rows: [{ label: "All Special Faculty", query: all("specialFaculty") }] },
  {
    key: "structure", label: "Departments and Courses", importedVia: "Principal > Departments > Import",
    rows: [
      { label: "Departments", query: all("departments") },
      { label: "Courses", query: all("courses") },
      { label: "Sections", query: all("sections") },
    ],
  },
  { key: "subjects", label: "Subjects", importedVia: "Academics > Curriculum > Import", rows: [{ label: "All Subjects", query: all("subjects") }] },
  { key: "holidays", label: "Holidays", importedVia: "Academic Calendar > Holidays > Import", rows: [{ label: "All Holidays", query: all("holidays") }] },
  {
    key: "attendance", label: "Attendance", importedVia: "Attendance Import (faculty) and Student Attendance Import (past days)",
    rows: [
      { label: "Faculty Attendance Records", query: all("attendanceRecords") },
      { label: "Student Attendance Sessions", query: all("studentAttendance") },
    ],
  },
  {
    key: "results", label: "Semester Results", importedVia: "Exam Cell > Semester Results > Import",
    rows: [
      { label: "Result Batches", query: all("semesterResultBatches") },
      { label: "Student Results", query: all("semesterResults") },
    ],
  },
  {
    key: "hiring", label: "Candidates", importedVia: "HR / HOD > Candidates > Import",
    rows: [
      { label: "Candidates", query: all("candidates") },
      { label: "Applications", query: all("candidateApplications") },
    ],
  },
  { key: "library", label: "Library Books", importedVia: "Library > Books > Import", rows: [{ label: "All Books", query: all("books") }] },
  { key: "research", label: "Publications", importedVia: "R&D > Publications > Import", rows: [{ label: "All Publications", query: all("publications") }] },
];

export interface DataStatusCollege { id: string; tag: "VIT" | "VWU"; name: string }
export interface DataStatusResult {
  at: number;
  colleges: DataStatusCollege[];
  groups: { key: string; label: string; importedVia: string; rows: { label: string; counts: Record<string, number | null> }[] }[];
  /** Count queries run (each bills one read per 1,000 entries it covers, at least one). */
  queries: number;
}

const countOf = async (q: Query): Promise<number | null> => {
  try { return (await q.count().get()).data().count; } catch { return null; } // a count that cannot run shows "-", not a wrong 0
};

export async function collectDataStatus(db: Firestore, now = Date.now()): Promise<DataStatusResult> {
  const snap = await db.collection("colleges").select("name").get();
  const colleges: DataStatusCollege[] = snap.docs
    .map((d) => ({ id: d.id, name: String(d.get("name") ?? d.id), tag: statusCollegeTag(String(d.get("name") ?? ""), d.id) }))
    .filter((c): c is DataStatusCollege => c.tag !== null)
    .sort((a, b) => a.tag.localeCompare(b.tag));
  let queries = 0;
  const groups = await Promise.all(DATA_GROUPS.map(async (g) => ({
    key: g.key, label: g.label, importedVia: g.importedVia,
    rows: await Promise.all(g.rows.map(async (r) => {
      const counts: Record<string, number | null> = {};
      await Promise.all(colleges.map(async (c) => {
        queries += 1;
        counts[c.id] = await countOf(r.query(db.collection("colleges").doc(c.id)));
      }));
      return { label: r.label, counts };
    })),
  })));
  return { at: now, colleges, groups, queries };
}
