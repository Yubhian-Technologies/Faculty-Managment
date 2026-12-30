"use client";

import { useState, type ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TableSkeleton } from "@/components/shared/SkeletonLoader";
import { SubjectBlockRow } from "@/components/shared/SubjectBlockRow";
import { groupByCategory } from "@/lib/studentAttendance/subjectCategory";
import type { MenteeAttendance, MenteeInternalMarks, MenteeResults } from "@/lib/mentoring/progress";
import type { StudentProfile } from "@/lib/studentProfile/assemble";
import type { StudentCieSubject } from "@/lib/studentProfile/cie";
import { cgpaStanding } from "@/lib/studentProfile/standing";
import type { ProfileViewAccess } from "@/lib/studentProfile/view";
import { semLabel } from "@/lib/academic/format";
import { dmy, formatCurrency, formatDate } from "@/lib/utils";
import { resolveStudentDocumentTypeLabel, type StudentDocument } from "@/types";

// The tabs of the on-screen student profile. Each tab asks for its own section only, the first time it is opened;
// the Overview figures share those same requests (react-query), so nothing is read twice.

const CURRENT = "current";

async function get<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? "Unable to load this section. Refresh the page and try again.");
  return json;
}

function usePart<T>(studentId: string, part: string, query = "", enabled = true) {
  return useQuery({
    queryKey: ["student-profile", studentId, part, query],
    queryFn: () => get<T>(`/api/college/students/${studentId}/profile-view?part=${part}${query}`),
    staleTime: 5 * 60_000,
    retry: false,
    enabled,
    placeholderData: keepPreviousData,
  });
}

/** What this viewer may open; no data = no tabs (the page stays as it was). */
export function useProfileAccess(studentId: string) {
  return usePart<ProfileViewAccess>(studentId, "access").data;
}

const percent = (v: number | null | undefined) => (v == null ? "-" : `${v.toFixed(2)}%`);
const words = (s: string) => (s ? s.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : "-");

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-medium text-foreground">{title}</h3>
          {aside}
        </div>
        {children}
      </CardContent>
    </Card>
  );
}

/** A small read-only table. Scrolls inside its card on a phone; numbers line up on the right. A text row is a group heading. */
function Table({ head, rows, numeric = [], empty }: { head: string[]; rows: (ReactNode[] | string)[]; numeric?: number[]; empty: string }) {
  if (rows.length === 0) return <p className="py-4 text-center text-sm text-muted-foreground">{empty}</p>;
  const align = (i: number) => (numeric.includes(i) ? "text-right tabular-nums" : "text-left");
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full text-sm">
        <thead className="bg-muted">
          <tr>{head.map((h, i) => <th key={i} className={`whitespace-nowrap px-3 py-2 text-xs font-medium text-muted-foreground ${align(i)}`}>{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((row, r) => typeof row === "string" ? <SubjectBlockRow key={r} label={row} colSpan={head.length} /> : (
            <tr key={r} className="hover:bg-muted/50">
              {row.map((cell, i) => <td key={i} className={`px-3 py-2 ${align(i)}`}>{cell}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Loadable<T>({ query, children }: { query: { data?: T; error: Error | null }; children: (data: T) => ReactNode }) {
  if (query.error) return <Card><CardContent className="p-4"><p className="text-sm text-destructive">{query.error.message}</p></CardContent></Card>;
  if (!query.data) return <TableSkeleton rows={4} cols={4} />;
  return <div className="space-y-4">{children(query.data)}</div>;
}

function Stat({ label, value, note, loading }: { label: string; value: string; note?: string; loading: boolean }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        {loading ? <div className="mt-2 h-7 w-20 animate-shimmer rounded-md bg-muted" /> : <p className="text-2xl font-semibold tabular-nums text-foreground">{value}</p>}
        {note && !loading && <p className="text-xs text-muted-foreground">{note}</p>}
      </CardContent>
    </Card>
  );
}

// "No fee dues" means nothing is overdue; beside a balance still to be paid it reads as a contradiction.
const feeNote = (standing: string | undefined, balance: number) => (balance > 0 && standing === "No fee dues" ? "Nothing overdue" : standing);
const totalBalance = (fees: StudentProfile["fees"] | undefined) => fees?.accounts.reduce((n, a) => n + a.balance, 0) ?? 0;

export function ProfileStats({ studentId }: { studentId: string }) {
  const results = usePart<MenteeResults>(studentId, "results");
  const attendance = usePart<MenteeAttendance>(studentId, "attendance");
  const fees = usePart<StudentProfile["fees"]>(studentId, "fees");
  const cgpa = results.data ? cgpaStanding({ results: results.data }) : null;
  const balance = totalBalance(fees.data);
  const loading = (q: { data?: unknown; error: Error | null }) => !q.data && !q.error;
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      <Stat label="CGPA" loading={loading(results)} value={cgpa?.withheld ? "Withheld" : cgpa?.cgpa != null ? cgpa.cgpa.toFixed(results.data?.decimals ?? 2) : "-"} />
      <Stat label="Attendance" loading={loading(attendance)} value={percent(attendance.data?.total.percent)} note={attendance.data?.scope.label} />
      <Stat label="Backlogs" loading={loading(results)} value={results.data ? String(results.data.backlogs.length) : "-"} />
      <Stat label="Fee Balance" loading={loading(fees)} value={fees.data?.accounts.length ? formatCurrency(balance) : "-"} note={feeNote(fees.data?.standing, balance)} />
    </div>
  );
}

export function AttendanceTab({ studentId }: { studentId: string }) {
  const [semester, setSemester] = useState(CURRENT);
  const query = usePart<MenteeAttendance>(studentId, "attendance", semester === CURRENT ? "" : `&semester=${semester}`);
  return (
    <Loadable query={query}>
      {(d) => (
        <Section
          title={d.scope.label}
          aside={d.semesters.length > 0 && (
            <Select value={semester} onValueChange={setSemester}>
              <SelectTrigger className="w-full sm:w-56" aria-label="Semester"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={CURRENT}>Current Semester</SelectItem>
                {d.semesters.map((s) => <SelectItem key={s.semester} value={String(s.semester)}>{s.label}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        >
          <p className="text-sm text-muted-foreground">
            {d.total.held > 0 ? `Attended ${d.total.attended} of ${d.total.held} periods (${percent(d.total.percent)}).` : "No classes have been recorded for this period."}
          </p>
          {d.subjects.length > 0 && (
            /* Theory / Practical / Co-Curricular blocks as on the Subjects Matrix, numbered from 1 inside each. */
            <Table head={["S.No", "Code", "Subject", "Held", "Attended", "Percentage"]} numeric={[3, 4, 5]} empty=""
              rows={groupByCategory(d.subjects).flatMap((g) => [g.heading, ...g.rows.map((s, i) => [i + 1, s.code, s.name, s.held, s.attended, percent(s.percent)])])} />
          )}
        </Section>
      )}
    </Loadable>
  );
}

export function MarksTab({ studentId }: { studentId: string }) {
  const results = usePart<MenteeResults>(studentId, "results");
  const marks = usePart<{ internal: MenteeInternalMarks; cie: StudentCieSubject[] }>(studentId, "marks");
  return (
    <div className="space-y-4">
      <Loadable query={results}>
        {(d) => d.semesters.length === 0 ? (
          <Section title="Semester Results"><p className="text-sm text-muted-foreground">No results have been published yet.</p></Section>
        ) : [...d.semesters].reverse().map((s) => (
          <Section key={s.semester} title={`Semester ${semLabel(s.semester, s.year)}`}
            aside={<div className="flex flex-wrap gap-2">
              <Badge variant="outline">SGPA {s.sgpaWithheld || s.sgpa == null ? "Withheld" : s.sgpa.toFixed(d.decimals)}</Badge>
              <Badge variant="outline">CGPA {s.cgpaWithheld || s.cgpa == null ? "Withheld" : s.cgpa.toFixed(d.decimals)}</Badge>
            </div>}>
            <Table head={["Code", "Subject", "Credits", "Grade", "Result"]} numeric={[2]} empty="No subjects."
              rows={s.subjects.map((x) => [x.code, x.name, x.credits, x.grade, <Badge key="r" variant={x.isPass ? "secondary" : "destructive"}>{x.isPass ? "Pass" : "Not Passed"}</Badge>])} />
          </Section>
        ))}
      </Loadable>
      <Loadable query={marks}>
        {(d) => (
          <>
            <Section title="Mid Marks">
              <Table head={["Subject", "Mid", "Marks", "Out Of"]} numeric={[1, 2, 3]} empty="No Mid marks yet."
                rows={d.internal.mids.map((m) => [m.subjectName, m.midNumber, m.absent ? "Absent" : m.total ?? "-", m.outOf])} />
            </Section>
            <Section title="Internal Marks">
              <Table head={["Subject", "Year", "Total", "Out Of"]} numeric={[1, 2, 3]} empty="No internal marks submitted yet."
                rows={d.internal.subjects.map((s) => [s.subjectName, s.year ?? "-", s.total ?? "-", s.maxTotal ?? "-"])} />
            </Section>
            <Section title="CIE Marks">
              <Table head={["Code", "Subject", "Units Submitted", "Marks", "Out Of"]} numeric={[2, 3, 4]} empty="No CIE marks yet."
                rows={d.cie.map((s) => [s.code, s.name, `${s.submittedUnits} of ${s.units.length}`, s.total, s.outOf])} />
            </Section>
          </>
        )}
      </Loadable>
    </div>
  );
}

export function FeesTab({ studentId }: { studentId: string }) {
  const query = usePart<StudentProfile["fees"]>(studentId, "fees");
  return (
    <Loadable query={query}>
      {(d) => (
        <Section title="Fee Accounts" aside={d.standing && <Badge variant="outline">{feeNote(d.standing, totalBalance(d))}</Badge>}>
          <Table head={["Academic Year", "Category", "Fee", "Concession", "Government", "Student Share", "Paid", "Balance"]} numeric={[2, 3, 4, 5, 6, 7]} empty="No fee accounts yet."
            rows={d.accounts.map((a) => [a.academicYear, a.category ?? "-", formatCurrency(a.gross), formatCurrency(a.concession), formatCurrency(a.government), formatCurrency(a.studentShare), formatCurrency(a.paid), formatCurrency(a.balance)])} />
        </Section>
      )}
    </Loadable>
  );
}

export function CounsellingTab({ studentId }: { studentId: string }) {
  const query = usePart<StudentProfile["mentoring"]>(studentId, "counselling");
  return (
    <Loadable query={query}>
      {(d) => (
        <>
          <Section title="Counsellor">
            <p className="text-sm text-foreground">{d.mentorName ?? "No counsellor assigned."}</p>
            <p className="text-xs text-muted-foreground">Meetings recorded: {d.meetings}</p>
          </Section>
          {d.sections.map((s) => (
            <Section key={s.title} title={s.title}><Table head={s.columns} rows={s.rows} empty="Nothing recorded." /></Section>
          ))}
        </>
      )}
    </Loadable>
  );
}

function Documents({ studentId }: { studentId: string }) {
  const query = useQuery({
    queryKey: ["student-profile", studentId, "documents"],
    queryFn: () => get<{ documents: StudentDocument[] }>(`/api/college/students/${studentId}/documents`),
    staleTime: 60_000,
    retry: false,
  });
  return (
    <Loadable query={query}>
      {(d) => (
        <Section title="Documents">
          <Table head={["Document", "File", "Uploaded On"]} empty="No documents uploaded."
            rows={d.documents.map((doc) => [
              resolveStudentDocumentTypeLabel(doc),
              <a key="f" href={doc.fileUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-primary hover:underline">
                {doc.fileName}<ExternalLink className="size-4" />
              </a>,
              formatDate(doc.createdAt),
            ])} />
        </Section>
      )}
    </Loadable>
  );
}

export function RecordsTab({ studentId, documents }: { studentId: string; documents: boolean }) {
  const query = usePart<Pick<StudentProfile, "certificates" | "permissions" | "lifecycle">>(studentId, "records");
  return (
    <div className="space-y-4">
      {documents && <Documents studentId={studentId} />}
      <Loadable query={query}>
        {(d) => (
          <>
            <Section title="Certificates Issued">
              <Table head={["Certificate No", "Type", "Issued On", "Status"]} empty="No certificates issued."
                rows={d.certificates.map((c) => [c.number, c.type, formatDate(c.issuedAt), c.revoked ? "Revoked" : "Valid"])} />
            </Section>
            <Section title="Permissions" aside={d.permissions.total > 0 && <span className="text-xs text-muted-foreground">Latest {d.permissions.recent.length} of {d.permissions.total}</span>}>
              <Table head={["Title", "Category", "From", "To", "Status"]} empty="No permissions."
                rows={d.permissions.recent.map((p) => [p.title, p.category, dmy(p.from), dmy(p.to), words(p.status)])} />
            </Section>
            <Section title="Detention and Discontinuation History">
              <Table head={["Date", "Action", "By", "Reason"]} empty="No detention or discontinuation."
                rows={d.lifecycle.map((e) => [formatDate(e.at), words(e.action), e.byName, e.reason])} />
            </Section>
          </>
        )}
      </Loadable>
    </div>
  );
}
