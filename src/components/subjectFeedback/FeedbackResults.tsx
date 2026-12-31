"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Download, EyeOff, FileText, MessageSquare, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tag } from "@/components/dashboard/DashboardParts";
import { toast } from "@/hooks/useToast";
import { useAuth } from "@/hooks/useAuth";
import { useCollegeInfo } from "@/hooks/useCollegeInfo";
import { downloadTableXlsx } from "@/lib/attendance/tableExport";
import { downloadFacultyFeedbackPdf } from "@/lib/pdf/downloadFacultyFeedback";
import { dmy } from "@/lib/utils";
import type { FeedbackForm, FeedbackTargetSummary } from "@/types/subjectFeedback";
import { fbApi, romanYear, todayIST } from "./client";

type View = "mine" | "department" | "college";

// Results: every form the viewer may see, each subject + section with its figures. Faculty see their own, the HOD
// their department, the Principal / VP the whole college. Anonymous forms never show names.
export function FeedbackResults({ view }: { view: View }) {
  const { user } = useAuth();
  const { collegeInfo } = useCollegeInfo();
  const qc = useQueryClient();
  const results = useQuery({ queryKey: ["fb-results", view], queryFn: () => fbApi<{ results: FeedbackTargetSummary[] }>(`/api/college/subject-feedback/results?view=${view}`) });
  const forms = useQuery({ queryKey: ["fb-forms", view], queryFn: () => fbApi<{ forms: FeedbackForm[] }>(`/api/college/subject-feedback/forms?view=${view}`) });
  const [open, setOpen] = useState<string | null>(null);
  const byForm = useMemo(() => {
    const m = new Map<string, FeedbackTargetSummary[]>();
    for (const r of results.data?.results ?? []) m.set(r.formId, [...(m.get(r.formId) ?? []), r]);
    return [...m.entries()];
  }, [results.data]);
  const formOf = (id: string) => forms.data?.forms.find((f) => f.id === id);
  const today = todayIST();

  const change = async (formId: string, action: "CLOSE" | "EXTEND", closesOn?: string) => {
    try {
      await fbApi(`/api/college/subject-feedback/forms/${formId}`, "PATCH", { action, closesOn });
      toast({ title: action === "CLOSE" ? "Feedback closed." : "Close date extended." });
      await qc.invalidateQueries({ queryKey: ["fb-results"] });
      await qc.invalidateQueries({ queryKey: ["fb-forms"] });
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
  };

  const exportExcel = async (title: string, list: FeedbackTargetSummary[]) => {
    const qs = list[0]?.questions ?? [];
    await downloadTableXlsx({
      title, subtitle: list[0]?.anonymous ? "Anonymous feedback" : "Named feedback",
      headers: ["Faculty", "Subject", "Department", "Year", "Section", "Responses", "Students", "Total (out of 100)", ...qs.map((q, i) => `Q${i + 1}. ${q.text}`)],
      rows: list.map((r) => [r.target.facultyName, r.target.subjectName, r.target.department, romanYear(r.target.year), r.target.sectionName, r.responses, r.target.strength, r.visible ? (r.score ?? "-") : "Too few answers",
        ...r.questions.map((q) => (r.visible ? (q.score ?? "-") : "-"))]),
      college: collegeInfo?.name ? { name: collegeInfo.name, logoUrl: collegeInfo.logoUrl ?? undefined } : undefined,
    }, title.replace(/[^A-Za-z0-9]+/g, "-"));
  };

  // The college's feedback sheet, one page per subject + section, dated the last day students could answer.
  const exportPdf = async (title: string, list: FeedbackTargetSummary[]) => {
    const ready = list.filter((r) => r.visible && r.responses > 0);
    if (ready.length === 0) { toast({ variant: "destructive", title: "No results to report yet." }); return; }
    try {
      await downloadFacultyFeedbackPdf(ready, today < ready[0].closesOn ? today : ready[0].closesOn, title);
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
  };

  if (results.isLoading) return <div className="h-40 animate-pulse rounded-lg bg-muted" />;
  if (results.isError) return <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">{(results.error as Error).message}</p>;
  if (byForm.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-2xl border bg-card p-10 text-center">
        <MessageSquare className="h-8 w-8 text-muted-foreground" />
        <p className="font-semibold">No feedback yet</p>
        <p className="text-sm text-muted-foreground">Feedback forms opened for {view === "mine" ? "your subjects" : view === "department" ? "your department" : "the college"} appear here with their results.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {byForm.map(([formId, list]) => {
        const f = formOf(formId);
        const head = list[0];
        const state = head.status === "CLOSED" || today > head.closesOn ? "Closed" : today < head.opensOn ? "Opens Soon" : "Open";
        const canChange = !!f && state !== "Closed" && (f.openedBy.uid === user?.uid || view === "college");
        return (
          <section key={formId} className="space-y-2 rounded-2xl border bg-card p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="flex flex-wrap items-center gap-2 font-semibold">{head.formTitle}
                  <Tag tone={state === "Open" ? "good" : state === "Closed" ? "info" : "warn"}>{state}</Tag>
                  <span className="inline-flex items-center gap-1 text-xs font-normal text-muted-foreground">{head.anonymous ? <><EyeOff className="h-3.5 w-3.5" />Anonymous</> : <><UserRound className="h-3.5 w-3.5" />Named</>}</span>
                </h3>
                <p className="text-xs text-muted-foreground">{dmy(head.opensOn)} to {dmy(head.closesOn)}{f ? ` · opened by ${f.openedBy.name}` : ""}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {canChange && <ExtendButton current={head.closesOn} onExtend={(d) => void change(formId, "EXTEND", d)} />}
                {canChange && <Button size="sm" variant="outline" onClick={() => { if (window.confirm("Close this feedback now? Students can no longer answer.")) void change(formId, "CLOSE"); }}>Close Now</Button>}
                <Button size="sm" variant="outline" onClick={() => void exportPdf(head.formTitle, list)}><FileText className="mr-1.5 h-4 w-4" />PDF</Button>
                <Button size="sm" variant="outline" onClick={() => void exportExcel(head.formTitle, list)}><Download className="mr-1.5 h-4 w-4" />Excel</Button>
              </div>
            </div>
            <ul className="divide-y">
              {list.map((r) => {
                const key = `${formId}|${r.target.assignmentId}`;
                const isOpen = open === key;
                return (
                  <li key={key}>
                    <button type="button" onClick={() => setOpen(isOpen ? null : key)} className="flex w-full flex-wrap items-center justify-between gap-2 py-2.5 text-left text-sm hover:bg-muted/40">
                      <span className="flex min-w-0 items-center gap-2">
                        {isOpen ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
                        <span className="min-w-0 break-words">
                          <span className="font-medium">{r.target.subjectName}</span> · {r.target.sectionName} ({romanYear(r.target.year)} Year)
                          {view !== "mine" && <span className="block text-xs text-muted-foreground">{r.target.facultyName} · {r.target.department}</span>}
                        </span>
                      </span>
                      <span className="flex items-center gap-3 text-xs text-muted-foreground">
                        <span>{r.responses} of {r.target.strength} answered</span>
                        <span className="text-sm font-semibold text-foreground">{r.visible && r.score != null ? `${r.score} / 100` : "-"}</span>
                      </span>
                    </button>
                    {isOpen && r.visible && r.responses > 0 && <Button size="sm" variant="outline" className="mb-3 ml-6" onClick={() => void exportPdf(`${r.target.facultyName} ${r.target.subjectName} ${r.target.sectionName}`, [r])}><FileText className="mr-1.5 h-4 w-4" />Report PDF</Button>}
                    {isOpen && <TargetDetail r={r} />}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function ExtendButton({ current, onExtend }: { current: string; onExtend: (d: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [d, setD] = useState(current);
  if (!editing) return <Button size="sm" variant="outline" onClick={() => setEditing(true)}>Extend</Button>;
  return (
    <span className="flex items-center gap-2">
      <Input type="date" value={d} min={current} onChange={(e) => setD(e.target.value)} className="h-9 w-40" />
      <Button size="sm" disabled={!d || d <= current} onClick={() => { onExtend(d); setEditing(false); }}>Save</Button>
    </span>
  );
}

function TargetDetail({ r }: { r: FeedbackTargetSummary }) {
  if (!r.visible) {
    return <p className="mb-3 ml-6 rounded-md bg-muted/50 p-3 text-sm text-muted-foreground">Anonymous feedback is shown once at least 5 students have answered ({r.responses} so far), so nobody can be identified.</p>;
  }
  if (r.responses === 0) return <p className="mb-3 ml-6 text-sm text-muted-foreground">No answers yet.</p>;
  return (
    <div className="mb-4 ml-6 space-y-4">
      {r.categories.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {r.categories.map((c) => <span key={c.name} className="rounded-md border px-2 py-1 text-xs">{c.name}: <span className="font-semibold">{c.score}</span></span>)}
        </div>
      )}
      <ul className="space-y-2">
        {r.questions.map((q, i) => (
          <li key={q.id} className="space-y-1">
            {q.category && q.category !== r.questions[i - 1]?.category && <p className="pt-1 text-sm font-semibold">{q.category}</p>}
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm"><span className="min-w-0 break-words">{i + 1}. {q.text}</span><span className="font-semibold tabular-nums">{q.score ?? "-"}</span></div>
            <div className="h-2 rounded-full bg-muted"><div className="h-2 rounded-full bg-primary" style={{ width: `${((q.average ?? 0) / 5) * 100}%` }} /></div>
            <p className="text-[11px] text-muted-foreground">{q.spread.map((n, k) => `${k + 1}★ ${n}`).join(" · ")}</p>
          </li>
        ))}
      </ul>
      {r.comments.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-sm font-medium">Comments ({r.comments.length})</p>
          <ul className="space-y-1.5">
            {r.comments.map((c, i) => (
              <li key={i} className="rounded-md border p-2 text-sm break-words">{c.text}{c.student ? <span className="mt-0.5 block text-xs text-muted-foreground">{c.student.name} · {c.student.rollNumber}</span> : null}</li>
            ))}
          </ul>
        </div>
      )}
      {r.rows && r.rows.length > 0 && (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-xs">
            <thead><tr className="bg-muted/50"><th className="p-2 text-left">Regd. No</th><th className="p-2 text-left">Name</th>{r.questions.map((q, i) => <th key={q.id} className="p-2 text-center" title={q.text}>Q{i + 1}</th>)}<th className="p-2 text-center">Average</th></tr></thead>
            <tbody>{r.rows.map((s) => (
              <tr key={s.rollNumber} className="border-t"><td className="p-2 font-mono">{s.rollNumber}</td><td className="p-2">{s.name}</td>{r.questions.map((q) => <td key={q.id} className="p-2 text-center">{s.ratings[q.id] ?? "-"}</td>)}<td className="p-2 text-center font-semibold">{s.average.toFixed(2)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
