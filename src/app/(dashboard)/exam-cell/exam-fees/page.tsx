"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/hooks/useToast";
import { buildCourseGroups } from "@/lib/departments/hodScope";
import { courseYearNumbers } from "@/lib/college/courseYears";
import { examHeldLabel } from "@/lib/examResults/sheet";
import { dmy } from "@/lib/utils";
import { semLabel } from "@/lib/academic/format";
import { api, errorText, selectClass } from "@/components/examFees/client";
import { FeeDates, type SlabDraft } from "@/components/examFees/SlabsInput";
import type { Course, CourseYearTiming, ExamFeeNotification } from "@/types";
import type { ExamResultType } from "@/types/examResults";

const TYPE_LABEL: Record<ExamResultType, string> = { REGULAR: "Regular", SUPPLEMENTARY: "Supplementary", REVALUATION: "Revaluation" };

export default function ExamFeesPage() {
  const [list, setList] = useState<(ExamFeeNotification & { payments?: number | null })[] | null>(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    api<{ notifications: (ExamFeeNotification & { payments?: number | null })[] }>("/api/college/exam-fees/notifications")
      .then((d) => setList(d.notifications)).catch((e) => setError(errorText(e)));
  }, []);

  return (
    <div className="space-y-4">
      <PageHeader title="Exam Fees" description="Release an exam fee notification, set the fee for each subject and see who has paid."
        actions={!error && <Button onClick={() => setCreating((v) => !v)}><Plus className="mr-1 h-4 w-4" />New Notification</Button>} />
      {error && <p className="text-sm text-muted-foreground">{error}</p>}
      {creating && <NewNotification />}
      {!error && list === null && <div className="h-40 animate-pulse rounded-lg bg-muted" />}
      {list?.length === 0 && !creating && <p className="text-sm text-muted-foreground">No notifications yet.</p>}
      <div className="space-y-2">
        {list?.map((n) => (
          <Card key={n.id}><CardContent className="flex flex-wrap items-center justify-between gap-2 p-4">
            <div>
              <p className="font-medium">{n.title}</p>
              <p className="text-sm text-muted-foreground">{n.courseName} · Year {n.year} · Semester {semLabel(n.semester, n.year)} · {TYPE_LABEL[n.examType]} {examHeldLabel(n.examMonth)} · pay by {dmy(n.lastDate)}</p>
            </div>
            <div className="flex items-center gap-2">
              {typeof n.payments === "number" && <span className="text-sm text-muted-foreground tabular-nums">{n.payments.toLocaleString("en-IN")} {n.payments === 1 ? "payment" : "payments"}</span>}
              <Badge variant="outline">{n.status === "DRAFT" ? "Draft" : n.status === "PUBLISHED" ? "Released" : "Closed"}</Badge>
              <Button asChild variant="outline" size="sm"><Link href={`/exam-cell/exam-fees/${n.id}`}>{n.status === "DRAFT" ? "Open" : "Open Dashboard"}</Link></Button>
            </div>
          </CardContent></Card>
        ))}
      </div>
    </div>
  );
}

function NewNotification() {
  const router = useRouter();
  const [courses, setCourses] = useState<Course[]>([]);
  const [timings, setTimings] = useState<CourseYearTiming[]>([]);
  const [regulations, setRegulations] = useState<string[]>([]);
  const [options, setOptions] = useState<{ branches: string[]; exams: { examType: string; examHeld: string }[] }>({ branches: [], exams: [] });
  const [courseKey, setCourseKey] = useState("");
  const [year, setYear] = useState("");
  const [semester, setSemester] = useState("");
  const [examType, setExamType] = useState<ExamResultType>("REGULAR");
  const [examMonth, setExamMonth] = useState("");
  const [target, setTarget] = useState("");
  const [regulation, setRegulation] = useState("");
  const [branches, setBranches] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [declaration, setDeclaration] = useState("");
  const [lastDate, setLastDate] = useState("");
  const [slabs, setSlabs] = useState<SlabDraft[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<{ courses?: Course[] }>("/api/college/courses").then((d) => setCourses(d.courses ?? [])).catch(() => toast({ variant: "destructive", title: "Unable to load courses." }));
  }, []);
  const groups = useMemo(() => buildCourseGroups(courses), [courses]);
  const group = groups.find((g) => g.key === courseKey) ?? null;

  useEffect(() => {
    if (!group) return;
    let cancelled = false;
    api<{ timings?: CourseYearTiming[] }>(`/api/college/course-year-timings?courseId=${encodeURIComponent(group.courseIds.join(","))}`)
      .then((d) => { if (!cancelled) setTimings(d.timings ?? []); }).catch(() => { if (!cancelled) setTimings([]); });
    api<{ regulations?: { regulation: string }[] }>(`/api/college/exam-results/options?courseKey=${encodeURIComponent(group.key)}`)
      .then((d) => { if (!cancelled) setRegulations((d.regulations ?? []).map((r) => r.regulation)); }).catch(() => { if (!cancelled) setRegulations([]); });
    return () => { cancelled = true; };
  }, [group]);

  useEffect(() => {
    if (!group || !year) return;
    let cancelled = false;
    const q = new URLSearchParams({ courseIds: group.courseIds.join(","), year, courseKey: group.key, semester });
    api<typeof options>(`/api/college/exam-fees/options?${q}`)
      .then((d) => { if (!cancelled) setOptions(d); }).catch(() => { if (!cancelled) setOptions({ branches: [], exams: [] }); });
    return () => { cancelled = true; };
  }, [group, year, semester]);

  const semesters = useMemo(() => {
    const y = Number(year);
    if (!y) return [];
    const own = [...new Set(timings.filter((t) => Number(t.year) === y).flatMap((t) => (t.semesters ?? []).map((s) => s.semester)))].sort((a, b) => a - b);
    return own.length > 0 ? own : [2 * y - 1, 2 * y];
  }, [timings, year]);

  async function create() {
    if (!group) { toast({ variant: "destructive", title: "Select a course." }); return; }
    setSaving(true);
    try {
      const [targetType, examHeld] = target.split("|");
      const d = await api<{ notification: ExamFeeNotification }>("/api/college/exam-fees/notifications", "POST", {
        title, instructions, declaration, courseKey: group.key, courseName: group.name, courseIds: group.courseIds,
        year: Number(year), semester: Number(semester), regulation, branches, examType, examMonth,
        ...(examType === "REVALUATION" ? { target: { examType: targetType, examHeld } } : {}),
        lastDate, slabs: slabs.map((s) => ({ lastDate: s.lastDate, fine: Number(s.fine) })),
      });
      router.push(`/exam-cell/exam-fees/${d.notification.id}`);
    } catch (e) { toast({ variant: "destructive", title: errorText(e) }); setSaving(false); }
  }

  const field = (id: string, label: string, value: string, set: (v: string) => void, choices: [string, string][], empty: string, disabled = false) => (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <select id={id} className={selectClass} value={value} disabled={disabled} onChange={(e) => set(e.target.value)}>
        <option value="">{empty}</option>
        {choices.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </div>
  );

  return (
    <Card>
      <CardHeader><CardTitle>New Notification</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          {field("ef-course", "Course *", courseKey, (v) => { setCourseKey(v); setYear(""); setSemester(""); setRegulation(""); setBranches([]); }, groups.map((g) => [g.key, g.name]), "Select a course")}
          {field("ef-year", "Year *", year, (v) => { setYear(v); setSemester(""); setBranches([]); }, (group ? courseYearNumbers(group.durationYears) : []).map((y) => [String(y), `Year ${y}`]), "Select a year", !group)}
          {field("ef-sem", "Semester *", semester, setSemester, semesters.map((s) => [String(s), `Semester ${s}`]), "Select a semester", !year)}
          {field("ef-type", "Exam Type *", examType, (v) => setExamType((v || "REGULAR") as ExamResultType), Object.entries(TYPE_LABEL) as [string, string][], "Select the exam type")}
          <div className="space-y-1"><Label htmlFor="ef-month">Exam Month *</Label><Input id="ef-month" type="month" value={examMonth} onChange={(e) => setExamMonth(e.target.value)} /></div>
          {field("ef-reg", "Regulation", regulation, setRegulation, regulations.map((r) => [r, r]), "All regulations", !group)}
          {examType === "REVALUATION" && field("ef-target", "Exam Being Revalued *", target, setTarget,
            options.exams.map((x) => [`${x.examType}|${x.examHeld}`, `${TYPE_LABEL[x.examType as ExamResultType]} ${examHeldLabel(x.examHeld)}`]),
            options.exams.length ? "Select the exam" : "No published results for this semester", !semester)}
        </div>
        {options.branches.length > 0 && (
          <div className="space-y-2">
            <Label>Branches (none ticked = every branch)</Label>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {options.branches.map((b) => (
                <label key={b} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={branches.includes(b)} onCheckedChange={(v) => setBranches((cur) => (v ? [...cur, b] : cur.filter((x) => x !== b)))} />{b}
                </label>
              ))}
            </div>
          </div>
        )}
        <div className="space-y-1"><Label htmlFor="ef-title">Title *</Label><Input id="ef-title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="ef-note">Instructions</Label><Textarea id="ef-note" value={instructions} maxLength={2000} onChange={(e) => setInstructions(e.target.value)} /></div>
        <div className="space-y-1">
          <Label htmlFor="ef-declaration">Declaration</Label>
          <Textarea id="ef-declaration" value={declaration} maxLength={1000} placeholder="e.g. I declare that the subjects I have selected are correct and that the fee paid is not refundable." onChange={(e) => setDeclaration(e.target.value)} />
          <p className="text-xs text-muted-foreground">Students must tick this text before they can pay. Leave it empty for no declaration.</p>
        </div>
        <FeeDates lastDate={lastDate} slabs={slabs} onChange={(d, s) => { setLastDate(d); setSlabs(s); }} />
        <Button onClick={() => void create()} loading={saving}>Create and Set Fees</Button>
      </CardContent>
    </Card>
  );
}
