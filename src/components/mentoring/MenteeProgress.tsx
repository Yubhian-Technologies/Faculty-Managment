"use client";

import { DownloadProfileButton, ViewProfileButton } from "@/components/studentProfile/DownloadProfileButton";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { MENTORING_NOTE_MAX_LENGTH } from "@/types/mentoring";
import { MenteeRecord } from "./record/MenteeRecord";
import { getJson } from "./record/recordApi";
import { semLabel } from "@/lib/academic/format";

// One mentee's progress for their mentor / HOD: the mentoring record (which also carries the whole student profile), attendance,
// semester results, internal marks, and the mentor's own notes. Each tab loads
// only when opened (see api/college/mentoring/students/[id]).

type Tab = "record" | "attendance" | "results" | "internal" | "notes";
const TABS: { key: Tab; label: string }[] = [
  { key: "record", label: "Counselling Record" },
  { key: "attendance", label: "Attendance" },
  { key: "results", label: "Semester Results" },
  { key: "internal", label: "Internal Marks" },
  { key: "notes", label: "Counselling Notes" },
];

interface ProfileData {
  student: {
    id: string; name: string; rollNumber: string; department: string; secondaryDepartment: string | null;
    course: string; section: string; year: number; batch: string; status: string; profilePhotoUrl: string | null; mentorName: string | null;
  };
}
interface AttendanceData {
  semesters: { semester: number; label: string }[];
  scope: { label: string; from: string | null; to: string | null };
  subjects: { subjectId: string; code: string; name: string; held: number; attended: number; percent: number | null }[];
  total: { held: number; attended: number; percent: number | null };
}
interface ResultsData {
  semesters: {
    semester: number; year: number; academicYear: string;
    subjects: { code: string; name: string; credits: number; grade: string; points: number; isPass: boolean; earlier: { examType: string; grade: string }[] }[];
    sgpa: number | null; sgpaWithheld: boolean; cgpa: number | null; cgpaWithheld: boolean; backlogs: string[];
  }[];
  backlogs: string[];
  decimals: number;
}
interface InternalData {
  subjects: {
    subjectCode: string; subjectName: string; year: number | null; sectionName: string; facultyName: string;
    components: { id: string; name: string; maxMarks: number | null; marks: number | null }[];
    total: number | null; maxTotal: number | null;
  }[];
  /** Frozen Mid marks (the Exam Cell's final Mid marks). */
  mids?: { subjectCode: string; subjectName: string; midNumber: number; year: number | null; semester: number | null; facultyName: string; total: number | null; outOf: number; absent: boolean; parts: { name: string; max: number; marks: number | "AB" | null }[] }[];
}
interface NoteRow { id: string; text: string; authorUid: string; authorName: string; createdAt: string | null; mine: boolean }

function Loading() { return <p className="text-sm text-muted-foreground py-6">Loading…</p>; }
function Empty({ children }: { children: React.ReactNode }) { return <p className="text-sm text-muted-foreground py-6">{children}</p>; }
const pct = (p: number | null) => (p == null ? "—" : `${p.toFixed(1)}%`);

function useTabData<T>(url: string | null) {
  // The last answer is kept while the next one loads (a picker change must not blank its own options);
  // `loading` is derived from which url the held answer belongs to.
  const [state, setState] = useState<{ key: string | null; data: T | null; error: string | null }>({ key: null, data: null, error: null });
  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    getJson<T>(url)
      .then((data) => { if (!cancelled) setState({ key: url, data, error: null }); })
      .catch((e: Error) => { if (!cancelled) setState((s) => ({ key: url, data: s.data, error: e.message })); });
    return () => { cancelled = true; };
  }, [url]);
  const loading = !!url && state.key !== url;
  return { data: state.data, error: loading ? null : state.error, loading };
}

export function MenteeProgress({ studentId, backHref }: { studentId: string; backHref: string }) {
  const [tab, setTab] = useState<Tab>("record");
  const api = `/api/college/mentoring/students/${studentId}`;
  const profile = useTabData<ProfileData>(`${api}?part=profile`);
  const s = profile.data?.student;

  return (
    <div className="space-y-4">
      <Link href={backHref} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Back
      </Link>

      {profile.error && <Empty>{profile.error}</Empty>}
      {s && (
        <div className="flex items-center gap-4">
          {s.profilePhotoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={s.profilePhotoUrl} alt="" className="h-28 w-[5.25rem] rounded-md object-cover border shrink-0" />
          ) : (
            <div className="h-28 w-[5.25rem] rounded-md bg-muted flex items-center justify-center text-2xl font-semibold text-muted-foreground border shrink-0">
              {s.name.slice(0, 1).toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight truncate">{s.name}</h1>
            <p className="text-sm text-muted-foreground">
              {s.rollNumber || "No Regd. No"} · {s.secondaryDepartment || s.department} · Year {s.year}{s.section ? ` · Section ${s.section}` : ""}
              {s.batch ? ` · Batch ${s.batch}` : ""}
            </p>
            {s.status && s.status !== "REGULAR" && <Badge variant="outline" className="mt-1">{s.status}</Badge>}
            <div className="mt-2 flex flex-wrap gap-2"><DownloadProfileButton studentId={studentId} /><ViewProfileButton studentId={studentId} /></div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-1 border-b">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`px-3 py-2 text-sm font-medium -mb-px border-b-2 ${tab === t.key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "record" && <MenteeRecord studentId={studentId} studentName={s?.name ?? ""} rollNumber={s?.rollNumber ?? ""} />}
      {tab === "attendance" && <AttendanceTab api={api} />}
      {tab === "results" && <ResultsTab api={api} />}
      {tab === "internal" && <InternalTab api={api} />}
      {tab === "notes" && <NotesTab api={api} />}
    </div>
  );
}

function AttendanceTab({ api }: { api: string }) {
  const [semester, setSemester] = useState<string>("current");
  const url = `${api}?part=attendance${semester === "current" ? "" : `&semester=${semester}`}`;
  const { data, error, loading } = useTabData<AttendanceData>(url);
  const options = data?.semesters ?? [];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Select value={semester} onValueChange={setSemester}>
          <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="current">Current semester (till now)</SelectItem>
            {options.map((o) => <SelectItem key={o.semester} value={String(o.semester)}>{o.label}</SelectItem>)}
          </SelectContent>
        </Select>
        {data && <span className="text-sm text-muted-foreground">{data.scope.label}{data.scope.from && data.scope.to ? ` · ${data.scope.from} to ${data.scope.to}` : ""}</span>}
      </div>
      {loading && <Loading />}
      {error && <Empty>{error}</Empty>}
      {data && !loading && (data.subjects.length === 0 ? <Empty>No attendance has been marked in this period.</Empty> : (
        <Card>
          <CardContent className="pt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-muted-foreground border-b">
                <th className="py-2 pr-3 font-medium">Subject</th>
                <th className="py-2 pr-3 font-medium text-right">Held</th>
                <th className="py-2 pr-3 font-medium text-right">Attended</th>
                <th className="py-2 font-medium text-right">%</th>
              </tr></thead>
              <tbody>
                {data.subjects.map((r) => (
                  <tr key={r.subjectId} className="border-b last:border-0">
                    <td className="py-2 pr-3"><span className="font-medium">{r.code}</span> <span className="text-muted-foreground">{r.name}</span></td>
                    <td className="py-2 pr-3 text-right tabular-nums">{r.held}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{r.attended}</td>
                    <td className={`py-2 text-right tabular-nums ${r.percent != null && r.percent < 75 ? "text-red-600 font-medium" : ""}`}>{pct(r.percent)}</td>
                  </tr>
                ))}
                <tr className="font-semibold">
                  <td className="py-2 pr-3">Overall</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{data.total.held}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{data.total.attended}</td>
                  <td className={`py-2 text-right tabular-nums ${data.total.percent != null && data.total.percent < 75 ? "text-red-600" : ""}`}>{pct(data.total.percent)}</td>
                </tr>
              </tbody>
            </table>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function ResultsTab({ api }: { api: string }) {
  const { data, error, loading } = useTabData<ResultsData>(`${api}?part=results`);
  if (loading) return <Loading />;
  if (error) return <Empty>{error}</Empty>;
  if (!data || data.semesters.length === 0) return <Empty>No semester results have been published for this student yet.</Empty>;
  const fmt = (v: number | null, withheld: boolean) => (withheld ? "Withheld" : v == null ? "—" : v.toFixed(data.decimals));
  const latest = data.semesters[data.semesters.length - 1];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Badge variant="secondary">CGPA {fmt(latest.cgpa, latest.cgpaWithheld)}</Badge>
        {data.backlogs.length > 0
          ? <Badge variant="destructive">{data.backlogs.length} backlog{data.backlogs.length === 1 ? "" : "s"}: {data.backlogs.join(", ")}</Badge>
          : <Badge variant="outline">No backlogs</Badge>}
      </div>
      {[...data.semesters].reverse().map((sem) => (
        <Card key={sem.semester}>
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex flex-wrap items-center justify-between gap-2">
              <span>Semester {semLabel(sem.semester, sem.year)}{sem.year ? ` · Year ${sem.year}` : ""}{sem.academicYear ? ` · ${sem.academicYear}` : ""}</span>
              <span className="text-sm font-normal text-muted-foreground">
                SGPA <strong className="text-foreground">{fmt(sem.sgpa, sem.sgpaWithheld)}</strong> · CGPA <strong className="text-foreground">{fmt(sem.cgpa, sem.cgpaWithheld)}</strong>
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-muted-foreground border-b">
                <th className="py-2 pr-3 font-medium">Code</th>
                <th className="py-2 pr-3 font-medium">Subject</th>
                <th className="py-2 pr-3 font-medium text-right">Credits</th>
                <th className="py-2 pr-3 font-medium">Grade</th>
                <th className="py-2 font-medium text-right">Points</th>
              </tr></thead>
              <tbody>
                {sem.subjects.map((r) => (
                  <tr key={r.code} className="border-b last:border-0">
                    <td className="py-2 pr-3 font-medium">{r.code}</td>
                    <td className="py-2 pr-3">{r.name}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{r.credits}</td>
                    <td className="py-2 pr-3">
                      <span className={r.isPass ? "" : "text-red-600 font-medium"}>{r.grade}</span>
                      {r.earlier.length > 0 && (
                        <span className="ml-2 text-xs text-muted-foreground">
                          (earlier: {r.earlier.map((e) => `${e.grade}${e.examType === "SUPPLEMENTARY" ? " supp." : e.examType === "REVALUATION" ? " reval." : ""}`).join(", ")})
                        </span>
                      )}
                    </td>
                    <td className="py-2 text-right tabular-nums">{r.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function InternalTab({ api }: { api: string }) {
  const { data, error, loading } = useTabData<InternalData>(`${api}?part=internal`);
  if (loading) return <Loading />;
  if (error) return <Empty>{error}</Empty>;
  const mids = data?.mids ?? [];
  if (!data || (data.subjects.length === 0 && mids.length === 0)) return <Empty>No Mid or internal marks are available for this student yet.</Empty>;
  const years = [...new Set(data.subjects.map((x) => x.year))];
  return (
    <div className="space-y-5">
      {mids.length > 0 && <MidMarksCard mids={mids} />}
      {data.subjects.length > 0 && <p className="text-xs text-muted-foreground">Internal marks submitted by faculty; drafts are not included.</p>}
      {years.map((y) => (
        <div key={String(y)} className="space-y-3">
          <h3 className="text-sm font-semibold text-muted-foreground">{y != null ? `Year ${y}` : "Other"}</h3>
          <div className="grid gap-3 md:grid-cols-2">
            {data.subjects.filter((x) => x.year === y).map((sub) => (
              <Card key={`${sub.subjectCode}-${sub.sectionName}-${sub.facultyName}`}>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">{sub.subjectName}</CardTitle>
                  <p className="text-xs text-muted-foreground">{sub.subjectCode} · {sub.facultyName}</p>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-1 text-sm">
                    {sub.components.map((c) => (
                      <li key={c.id} className="flex justify-between gap-3">
                        <span className="text-muted-foreground">{c.name}</span>
                        <span className="tabular-nums">{c.marks ?? "—"}{c.maxMarks != null ? ` / ${c.maxMarks}` : ""}</span>
                      </li>
                    ))}
                    <li className="flex justify-between gap-3 border-t pt-1 font-semibold">
                      <span>Total</span>
                      <span className="tabular-nums">{sub.total ?? "—"}{sub.maxTotal != null ? ` / ${sub.maxTotal}` : ""}</span>
                    </li>
                  </ul>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Frozen Mid marks: one row per subject and semester, a column per Mid (absent = AB), parts shown under the total. */
function MidMarksCard({ mids }: { mids: NonNullable<InternalData["mids"]> }) {
  const midNos = [...new Set(mids.map((m) => m.midNumber))].sort((a, b) => a - b);
  const rows = new Map<string, { key: string; code: string; name: string; label: string; faculty: string; by: Record<number, (typeof mids)[number]> }>();
  for (const m of mids) {
    const key = `${m.year ?? ""}|${m.semester ?? ""}|${m.subjectCode || m.subjectName}`;
    const r = rows.get(key) ?? { key, code: m.subjectCode, name: m.subjectName, label: [m.year ? `Year ${m.year}` : "", m.semester ? `Semester ${semLabel(m.semester, m.year)}` : ""].filter(Boolean).join(" · "), faculty: m.facultyName, by: {} };
    r.by[m.midNumber] = m;
    rows.set(key, r);
  }
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Mid Marks</CardTitle>
        <p className="text-xs text-muted-foreground">Final Mid marks, shown once the Exam Cell freezes them.</p>
      </CardHeader>
      <CardContent className="overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="border-y bg-muted/40 text-xs text-muted-foreground">
            <tr><th className="px-3 py-2 text-left font-medium">Subject</th><th className="px-3 py-2 text-left font-medium">Semester</th>{midNos.map((n) => <th key={n} className="px-3 py-2 text-center font-medium">Mid-{n}</th>)}</tr>
          </thead>
          <tbody className="divide-y">
            {[...rows.values()].map((r) => (
              <tr key={r.key} className="align-top">
                <td className="px-3 py-2"><p className="font-medium">{r.name}</p><p className="text-xs text-muted-foreground">{r.code}{r.faculty ? ` · ${r.faculty}` : ""}</p></td>
                <td className="px-3 py-2 text-xs text-muted-foreground">{r.label || "-"}</td>
                {midNos.map((n) => {
                  const m = r.by[n];
                  if (!m) return <td key={n} className="px-3 py-2 text-center text-muted-foreground">-</td>;
                  return (
                    <td key={n} className="px-3 py-2 text-center">
                      <p className={m.absent ? "font-semibold text-destructive" : "font-semibold tabular-nums"}>{m.absent ? "AB" : `${m.total ?? "-"} / ${m.outOf}`}</p>
                      {m.parts.length > 1 && <p className="text-[11px] text-muted-foreground">{m.parts.map((p) => `${p.name} ${p.marks ?? "-"}/${p.max}`).join(" · ")}</p>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

function NotesTab({ api }: { api: string }) {
  const [notes, setNotes] = useState<NoteRow[] | null>(null);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    getJson<{ notes: NoteRow[] }>(`${api}/notes`)
      .then((d) => setNotes(d.notes))
      .catch((e: Error) => setError(e.message));
  }, [api]);
  useEffect(() => { load(); }, [load]);

  async function add() {
    const body = text.trim();
    if (!body) return;
    setSaving(true);
    try {
      const res = await fetch(`${api}/notes`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: body }) });
      const d = (await res.json().catch(() => ({}))) as { note?: NoteRow; error?: string };
      if (!res.ok || !d.note) throw new Error(d.error || "Unable to save the note");
      setNotes((prev) => [d.note as NoteRow, ...(prev ?? [])]);
      setText("");
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to save the note" });
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: string) {
    try {
      const res = await fetch(`${api}/notes/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || "Unable to delete the note");
      setNotes((prev) => (prev ?? []).filter((n) => n.id !== id));
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to delete the note" });
    }
  }

  return (
    <div className="space-y-4 max-w-3xl">
      <div className="space-y-2">
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={MENTORING_NOTE_MAX_LENGTH}
          rows={3}
          placeholder="Write what was discussed, concerns, follow-ups…"
        />
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground">Visible only to this student&apos;s counsellor and HOD, never to the student.</span>
          <Button size="sm" onClick={add} disabled={saving || !text.trim()}>{saving ? "Saving…" : "Add note"}</Button>
        </div>
      </div>
      {error && <Empty>{error}</Empty>}
      {!notes && !error && <Loading />}
      {notes && notes.length === 0 && <Empty>No notes yet.</Empty>}
      {notes?.map((n) => (
        <Card key={n.id}>
          <CardContent className="pt-4 space-y-1">
            <p className="text-sm whitespace-pre-wrap break-words">{n.text}</p>
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{n.authorName}{n.createdAt ? ` · ${new Date(n.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}` : ""}</span>
              {n.mine && (
                <button type="button" onClick={() => remove(n.id)} className="inline-flex items-center gap-1 hover:text-red-600">
                  <Trash2 className="h-3.5 w-3.5" /> Delete
                </button>
              )}
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
