"use client";

import { useEffect, useMemo, useState } from "react";
import { FileDown, FileSpreadsheet } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { toRoman } from "@/lib/academic/format";
import { useAuth } from "@/hooks/useAuth";
import { useCollegeInfo } from "@/hooks/useCollegeInfo";
import { dmy, type TopicRow } from "@/lib/studentAttendance/topicsCovered";
import { downloadTopicsCoveredPdf, downloadTopicsCoveredXlsx } from "@/lib/studentAttendance/topicsCoveredExport";

interface TopicSubject { assignmentId: string; subjectName: string; subjectCode: string; sectionName: string; year?: number; department: string }

const uniq = <T,>(list: T[]) => [...new Set(list)];
const onlyOne = <T,>(list: T[]) => (list.length === 1 ? list[0] : null);

const subjectLabel = (s: TopicSubject) => `${s.subjectName}${s.sectionName ? ` - ${s.sectionName}` : ""}`;

// "Topics covered": what the faculty member wrote as the class work when they
// submitted student attendance, one row per class day with that day's periods
// (the college's Topics Covered register). Always their own sessions.
export default function TopicsCoveredPage() {
  const { user } = useAuth();
  const { collegeInfo } = useCollegeInfo();
  const [subjects, setSubjects] = useState<TopicSubject[] | null>(null);
  // Department -> Year -> Section -> Subject: each list holds only what the one before allows (all from the
  // faculty's own submitted classes); a change clears the ones after it.
  const [dept, setDept] = useState("");
  const [year, setYear] = useState("");
  const [section, setSection] = useState("");
  const [assignmentId, setAssignmentId] = useState("");
  const list = useMemo(() => subjects ?? [], [subjects]);
  const depts = uniq(list.map((x) => x.department).filter(Boolean)).sort();
  const years = dept ? uniq(list.filter((x) => x.department === dept).map((x) => x.year ?? 0)).sort((a, b) => a - b) : [];
  const sections = dept && year ? uniq(list.filter((x) => x.department === dept && (x.year ?? 0) === Number(year)).map((x) => x.sectionName)).sort() : [];
  const subjectChoices = dept && year && section ? list.filter((x) => x.department === dept && (x.year ?? 0) === Number(year) && x.sectionName === section) : [];
  function pickDept(v: string) {
    setDept(v);
    const y = onlyOne(uniq(list.filter((x) => x.department === v).map((x) => x.year ?? 0)));
    if (y != null) pickYear(String(y), v); else { setYear(""); setSection(""); setAssignmentId(""); }
  }
  function pickYear(v: string, d = dept) {
    setYear(v);
    const sec = onlyOne(uniq(list.filter((x) => x.department === d && (x.year ?? 0) === Number(v)).map((x) => x.sectionName)));
    if (sec != null) pickSection(sec, d, v); else { setSection(""); setAssignmentId(""); }
  }
  function pickSection(v: string, d = dept, y = year) {
    setSection(v);
    setAssignmentId(onlyOne(list.filter((x) => x.department === d && (x.year ?? 0) === Number(y) && x.sectionName === v))?.assignmentId ?? "");
  }
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  // The pickers are a DRAFT; topics are read only when Load is pressed (`applied`).
  const [applied, setApplied] = useState<{ assignmentId: string; from: string; to: string; nonce: number } | null>(null);
  const [rows, setRows] = useState<TopicRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState<"" | "pdf" | "xlsx">("");

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/college/topics-covered");
        if (!res.ok) throw new Error();
        const json = (await res.json()) as { subjects?: TopicSubject[] };
        const list = json.subjects ?? [];
        setSubjects(list);
        // Pre-pick every filter that has only one choice.
        const d = onlyOne(uniq(list.map((x) => x.department)).filter(Boolean)) ?? "";
        const y = d ? onlyOne(uniq(list.filter((x) => x.department === d).map((x) => x.year ?? 0))) : null;
        const sec = d && y != null ? onlyOne(uniq(list.filter((x) => x.department === d && (x.year ?? 0) === y).map((x) => x.sectionName))) : null;
        const subj = sec != null ? onlyOne(list.filter((x) => x.department === d && (x.year ?? 0) === y && x.sectionName === sec)) : null;
        setDept(d); setYear(y != null ? String(y) : ""); setSection(sec ?? ""); setAssignmentId(subj?.assignmentId ?? "");
      } catch {
        toast({ variant: "destructive", title: "Unable to load your subjects" });
        setSubjects([]);
      }
    })();
  }, []);

  useEffect(() => {
    if (!applied) { setRows(null); return; }
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const qs = new URLSearchParams({ assignmentId: applied.assignmentId });
        if (applied.from) qs.set("from", applied.from);
        if (applied.to) qs.set("to", applied.to);
        const res = await fetch(`/api/college/topics-covered?${qs}`);
        const json = (await res.json()) as { rows?: TopicRow[]; error?: string };
        if (!res.ok) throw new Error(json.error || "Unable to load");
        if (!cancelled) setRows(json.rows ?? []);
      } catch (e) {
        if (!cancelled) {
          setRows([]);
          toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to load topics" });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [applied]);

  const current = subjects?.find((s) => s.assignmentId === applied?.assignmentId);
  const filtersChanged = applied !== null && (applied.assignmentId !== assignmentId || applied.from !== from || applied.to !== to);

  async function exportList(kind: "pdf" | "xlsx") {
    if (!rows || !current) return;
    setExporting(kind);
    try {
      const meta = { subject: subjectLabel(current), faculty: user?.name ?? "", college: collegeInfo ?? undefined };
      const base = `topics-covered-${(current.subjectCode || current.subjectName).replace(/[^A-Za-z0-9]+/g, "-")}`;
      if (kind === "pdf") await downloadTopicsCoveredPdf(rows, meta, base);
      else await downloadTopicsCoveredXlsx(rows, meta, base);
    } catch {
      toast({ variant: "destructive", title: "Download failed" });
    } finally {
      setExporting("");
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Topics Covered" description="View the day-wise classwork and topics recorded while marking attendance." />
      {subjects === null ? (
        <div className="h-40 rounded-lg border bg-muted/30 animate-pulse" />
      ) : subjects.length === 0 ? (
        <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No attendance has been submitted yet, so there are no topics to show.
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[14rem]">
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Department</label>
              <Select value={dept} onValueChange={pickDept}>
                <SelectTrigger className="h-9"><SelectValue placeholder="Select a department" /></SelectTrigger>
                <SelectContent>
                  {depts.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="min-w-[9rem]">
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Year</label>
              <Select value={year} onValueChange={(v) => pickYear(v)} disabled={!dept}>
                <SelectTrigger className="h-9"><SelectValue placeholder={dept ? "Select a year" : "Department first"} /></SelectTrigger>
                <SelectContent>
                  {years.map((y) => <SelectItem key={y} value={String(y)}>{y ? `${toRoman(y)} Year` : "Year Not Set"}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="min-w-[9rem]">
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Section</label>
              <Select value={section} onValueChange={(v) => pickSection(v)} disabled={!year}>
                <SelectTrigger className="h-9"><SelectValue placeholder={year ? "Select a section" : "Year first"} /></SelectTrigger>
                <SelectContent>
                  {sections.map((x) => <SelectItem key={x} value={x}>{x || "No Section"}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="min-w-[16rem]">
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Subject</label>
              <Select value={assignmentId} onValueChange={setAssignmentId} disabled={subjectChoices.length === 0}>
                <SelectTrigger className="h-9"><SelectValue placeholder={section ? "Select a subject" : "Section first"} /></SelectTrigger>
                <SelectContent>
                  {subjectChoices.map((x) => <SelectItem key={x.assignmentId} value={x.assignmentId}>{x.subjectName}{x.subjectCode ? ` (${x.subjectCode})` : ""}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">From</label>
              <Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="h-9" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">To</label>
              <Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="h-9" />
            </div>
            <Button
              size="sm"
              disabled={!assignmentId || loading}
              onClick={() => setApplied((prev) => ({ assignmentId, from, to, nonce: (prev?.nonce ?? 0) + 1 }))}
            >
              {loading ? "Loading…" : filtersChanged ? "Apply filters" : applied ? "Reload" : "Load"}
            </Button>
            <div className="ml-auto flex gap-2">
              <Button size="sm" variant="outline" disabled={!rows?.length || exporting !== ""} onClick={() => void exportList("pdf")}>
                <FileDown className="mr-1.5 h-3.5 w-3.5" />{exporting === "pdf" ? "Generating PDF..." : "PDF"}
              </Button>
              <Button size="sm" variant="outline" disabled={!rows?.length || exporting !== ""} onClick={() => void exportList("xlsx")}>
                <FileSpreadsheet className="mr-1.5 h-3.5 w-3.5" />{exporting === "xlsx" ? "Exporting Excel..." : "Excel"}
              </Button>
            </div>
          </div>

          {!applied ? (
            <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Pick the department, year, section and subject (and dates, if you want), then press Load.</div>
          ) : loading ? (
            <div className="h-40 rounded-lg border bg-muted/30 animate-pulse" />
          ) : !rows || rows.length === 0 ? (
            <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">No topics recorded for this subject in the chosen dates.</div>
          ) : (
            <Card>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                      <tr>
                        <th className="w-16 px-3 py-2 font-medium">S.No</th>
                        <th className="w-32 px-3 py-2 font-medium">Date</th>
                        <th className="w-36 px-3 py-2 font-medium">No. of Periods</th>
                        <th className="w-32 px-3 py-2 font-medium">Unit</th>
                        <th className="px-3 py-2 font-medium">Topics</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r, i) => (
                        <tr key={r.date} className="border-t align-top">
                          <td className="px-3 py-2">{i + 1}</td>
                          <td className="px-3 py-2">{dmy(r.date)}</td>
                          <td className="px-3 py-2">{r.periods.join(",") || "-"}</td>
                          <td className="px-3 py-2">{r.units || "-"}</td>
                          <td className="px-3 py-2">{r.topics || "-"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
