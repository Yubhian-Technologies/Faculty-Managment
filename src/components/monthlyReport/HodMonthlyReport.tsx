"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/useToast";
import { formatDateTime } from "@/lib/utils";
import { MonthSelect, recentMonths } from "./MonthSelect";
import type { MonthlyReport, MonthlyReportSection } from "@/types/monthlyReport";

// HOD > Monthly Report: one report per department they head, a list of points per section,
// Save Draft / Submit. A submitted report is read-only until the Principal / VP use Allow Edit.

interface MineResponse { sections: MonthlyReportSection[]; departments: { id: string; name: string }[]; reports: MonthlyReport[] }

export function HodMonthlyReport() {
  const { toast } = useToast();
  const [month, setMonth] = useState(() => recentMonths()[0]);
  const [data, setData] = useState<MineResponse | null>(null);
  const [deptId, setDeptId] = useState("");
  const [entries, setEntries] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState<"" | "load" | "save" | "submit">("load");

  const report = data?.reports.find((r) => r.departmentId === deptId) ?? null;
  const submitted = report?.status === "SUBMITTED";

  useEffect(() => {
    let live = true;
    fetch(`/api/college/monthly-reports/mine?month=${month}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error);
        return d as MineResponse;
      })
      .then((d) => {
        if (!live) return;
        setData(d);
        const dept = d.departments.some((x) => x.id === deptId) ? deptId : d.departments[0]?.id ?? "";
        setDeptId(dept);
        setEntries(d.reports.find((r) => r.departmentId === dept)?.entries ?? {});
      })
      .catch((e: Error) => toast({ variant: "destructive", title: "Unable to load the report.", description: e.message }))
      .finally(() => live && setBusy(""));
    return () => { live = false; };
    // deptId is read once per month load (kept when the new month has the same department).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month]);

  const pickMonth = (m: string) => { setBusy("load"); setMonth(m); };
  const pickDept = (id: string) => { setDeptId(id); setEntries(data?.reports.find((r) => r.departmentId === id)?.entries ?? {}); };

  // Active sections, plus any removed one that still holds points of this report.
  const sections = useMemo(
    () => (data?.sections ?? []).filter((s) => s.active || (entries[s.id]?.length ?? 0) > 0),
    [data, entries],
  );

  const setPoint = (sid: string, i: number, text: string) =>
    setEntries((e) => ({ ...e, [sid]: (e[sid] ?? []).map((p, j) => (j === i ? text : p)) }));
  const addPoint = (sid: string) => setEntries((e) => ({ ...e, [sid]: [...(e[sid] ?? []), ""] }));
  const removePoint = (sid: string, i: number) => setEntries((e) => ({ ...e, [sid]: (e[sid] ?? []).filter((_, j) => j !== i) }));

  async function save(submit: boolean) {
    if (submit && !confirm("Submit this report? Only the Principal can open it for editing after submitting.")) return;
    setBusy(submit ? "submit" : "save");
    try {
      const res = await fetch(`/api/college/monthly-reports/${month}/${deptId}`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entries, rev: report?.rev ?? 0, submit }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      const saved = d.report as MonthlyReport;
      setData((cur) => cur && { ...cur, reports: [...cur.reports.filter((r) => r.departmentId !== deptId), saved] });
      setEntries(saved.entries);
      toast({ title: submit ? "Report submitted." : "Draft saved." });
    } catch (e) {
      toast({ variant: "destructive", title: submit ? "Unable to submit the report." : "Unable to save the draft.", description: (e as Error).message });
    } finally {
      setBusy("");
    }
  }

  const departments = data?.departments ?? [];
  return (
    <div className="space-y-4">
      <PageHeader title="Monthly Report" description="Add points under each section for your department, then submit it to the Principal." />
      <div className="flex flex-wrap items-center gap-3">
        <MonthSelect value={month} onChange={pickMonth} />
        {departments.length > 1 && (
          <select className="h-9 rounded-md border bg-background px-3 text-sm" value={deptId} onChange={(e) => pickDept(e.target.value)} aria-label="Department">
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        )}
        {report && (
          <Badge variant={submitted ? "approved" : "pending"}>
            {submitted ? `Submitted${report.submittedAt ? ` on ${formatDateTime(new Date(report.submittedAt))}` : ""}` : "Draft"}
          </Badge>
        )}
      </div>

      {report && !submitted && report.reopenReason && (
        <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
          {report.reopenedByName ?? "The Principal"} opened this report for editing: {report.reopenReason}. Correct it and submit it again.
        </p>
      )}
      {busy === "load" ? (
        <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : !departments.length ? (
        <p className="text-sm text-muted-foreground">You do not head a department, so there is no report to fill.</p>
      ) : (
        <>
          {sections.map((s) => {
            const points = entries[s.id] ?? [];
            if (submitted && !points.length) return null;
            return (
              <Card key={s.id}>
                <CardHeader className="pb-2"><CardTitle className="text-base">{s.title}</CardTitle></CardHeader>
                <CardContent className="space-y-2">
                  {submitted ? (
                    <ul className="list-disc space-y-1 pl-5 text-sm">{points.map((p, i) => <li key={i} className="whitespace-pre-wrap">{p}</li>)}</ul>
                  ) : (
                    <>
                      {points.map((p, i) => (
                        <div key={i} className="flex items-start gap-2">
                          <span className="mt-2 text-sm text-muted-foreground">{i + 1}.</span>
                          <Textarea value={p} rows={2} placeholder={s.hint || "Enter a point."} onChange={(e) => setPoint(s.id, i, e.target.value)} />
                          <Button variant="ghost" size="icon" aria-label="Remove Point" onClick={() => removePoint(s.id, i)}><Trash2 className="h-4 w-4" /></Button>
                        </div>
                      ))}
                      <Button variant="outline" size="sm" onClick={() => addPoint(s.id)}><Plus className="mr-1 h-4 w-4" />Add Point</Button>
                    </>
                  )}
                </CardContent>
              </Card>
            );
          })}
          {!submitted && (
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={!!busy} onClick={() => save(false)}>
                {busy === "save" && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save Draft
              </Button>
              <Button disabled={!!busy} onClick={() => save(true)}>
                {busy === "submit" && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Submit
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
