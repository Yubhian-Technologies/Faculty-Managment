"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Download, Loader2, Plus, Settings2, Trash2, Unlock } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/useToast";
import { useCollegeInfo } from "@/hooks/useCollegeInfo";
import { formatDateTime } from "@/lib/utils";
import { consolidatedSections, departmentSections, monthLabel, type PrintSection } from "@/lib/monthlyReport/rules";
import { downloadDocx, downloadPdf, type ReportDoc } from "@/lib/monthlyReport/export";
import { MonthSelect, recentMonths } from "./MonthSelect";
import type { AutoPoint, MonthlyReport, MonthlyReportSection } from "@/types/monthlyReport";

// Principal / VP / College Admin (College Office reads) > Monthly Report: who has submitted,
// each department's report, the consolidated report, PDF / DOCX downloads, and the sections.

interface CollegeResponse {
  sections: MonthlyReportSection[];
  departments: { id: string; name: string; status: "NOT_STARTED" | "DRAFT" | "SUBMITTED"; submittedAt?: string }[];
  reports: MonthlyReport[];
}

type Tab = "status" | "department" | "consolidated";
const ALL = "__all__";

function Preview({ sections }: { sections: PrintSection[] }) {
  if (!sections.length) return <p className="text-sm text-muted-foreground">No points to show.</p>;
  return (
    <div className="space-y-4">
      {sections.map((s) => (
        <div key={s.title}>
          <h3 className="border-b pb-1 text-sm font-semibold uppercase text-primary">{s.title}</h3>
          {s.groups.map((g, i) => (
            <div key={i} className="mt-2">
              {g.department && <p className="text-sm font-semibold">{g.department}</p>}
              <ul className="list-disc space-y-1 pl-5 text-sm">{g.points.map((p, j) => <li key={j} className="whitespace-pre-wrap">{p}</li>)}</ul>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function PrincipalMonthlyReport() {
  const { toast } = useToast();
  const { collegeInfo } = useCollegeInfo();
  const [month, setMonth] = useState(() => recentMonths()[0]);
  const [tab, setTab] = useState<Tab>("status");
  const [data, setData] = useState<CollegeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [deptId, setDeptId] = useState(ALL);
  const [downloading, setDownloading] = useState(false);
  const [canEditSections, setCanEditSections] = useState(false);
  const [sectionsOpen, setSectionsOpen] = useState(false);
  const [reopen, setReopen] = useState<{ id: string; name: string } | null>(null);
  const [preview, setPreview] = useState<{ id: string; name: string } | null>(null);

  const load = useCallback(() => {
    fetch(`/api/college/monthly-reports?month=${month}`)
      .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error); return d as CollegeResponse; })
      .then(setData)
      .catch((e: Error) => toast({ variant: "destructive", title: "Unable to load the reports.", description: e.message }))
      .finally(() => setLoading(false));
  }, [month, toast]);
  useEffect(load, [load]);
  useEffect(() => {
    fetch("/api/college/monthly-reports/sections").then((r) => r.json()).then((d) => setCanEditSections(d.canEdit === true)).catch(() => {});
  }, []);

  const reports = useMemo(() => data?.reports ?? [], [data]);
  const label = monthLabel(month);

  const docs: ReportDoc[] = useMemo(() => {
    const secs = data?.sections ?? [];
    if (tab === "consolidated") {
      const all = consolidatedSections(secs, reports);
      return all.length ? [{ title: `Monthly Report - ${label}`, subtitle: "Consolidated", sections: all }] : [];
    }
    const picked = deptId === ALL ? reports : reports.filter((r) => r.departmentId === deptId);
    return picked.map((r) => ({ title: `Monthly Report - ${label}`, subtitle: `Department of ${r.departmentName}`, sections: departmentSections(secs, r) }))
      .filter((d) => d.sections.length > 0);
  }, [tab, deptId, data, reports, label]);

  async function download(kind: "pdf" | "docx") {
    if (!docs.length) return;
    setDownloading(true);
    try {
      const college = {
        name: collegeInfo?.name, affiliation: collegeInfo?.affiliation, address: collegeInfo?.address,
        logoUrl: collegeInfo?.hasCustomLogo ? collegeInfo.logoUrl : undefined,
      };
      const part = tab === "consolidated" ? "Consolidated" : deptId === ALL ? "All_Departments" : (reports.find((r) => r.departmentId === deptId)?.departmentName ?? "Department");
      const filename = `Monthly_Report_${month}_${part.replace(/[^A-Za-z0-9]+/g, "_")}.${kind}`;
      if (kind === "pdf") await downloadPdf(college, docs, filename);
      else await downloadDocx(college, docs, filename);
    } catch (e) {
      toast({ variant: "destructive", title: "Unable to download the report.", description: (e as Error).message });
    } finally {
      setDownloading(false);
    }
  }

  const submittedCount = data?.departments.filter((d) => d.status === "SUBMITTED").length ?? 0;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Monthly Report"
        description="Reports submitted by the departments, department-wise or consolidated."
        actions={canEditSections ? <Button variant="outline" onClick={() => setSectionsOpen(true)}><Settings2 className="mr-1 h-4 w-4" />Manage Sections</Button> : undefined}
      />
      <div className="flex flex-wrap items-center gap-2">
        <MonthSelect value={month} onChange={(m) => { setLoading(true); setMonth(m); }} />
        {(["status", "department", "consolidated"] as Tab[]).map((t) => (
          <Button key={t} size="sm" variant={tab === t ? "default" : "outline"} onClick={() => setTab(t)}>
            {t === "status" ? "Status" : t === "department" ? "Department-wise" : "Consolidated"}
          </Button>
        ))}
      </div>

      {loading ? (
        <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : !data ? null : tab === "status" ? (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">{submittedCount} of {data.departments.length} Departments Submitted</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-muted-foreground"><th className="py-2">Department</th><th>Status</th><th>Submitted On</th><th /></tr></thead>
              <tbody>
                {data.departments.map((d) => (
                  <tr key={d.id} className="border-b last:border-0">
                    <td className="py-2">{d.name}</td>
                    <td><Badge variant={d.status === "SUBMITTED" ? "approved" : d.status === "DRAFT" ? "pending" : "outline"}>
                      {d.status === "SUBMITTED" ? "Submitted" : d.status === "DRAFT" ? "Draft" : "Not Started"}
                    </Badge></td>
                    <td>{d.submittedAt ? formatDateTime(new Date(d.submittedAt)) : "-"}</td>
                    <td className="text-right">
                      {d.status !== "SUBMITTED" && <Button size="sm" variant="outline" onClick={() => setPreview({ id: d.id, name: d.name })}>Preview</Button>}
                      {canEditSections && d.status === "SUBMITTED" && <Button size="sm" variant="outline" onClick={() => setReopen({ id: d.id, name: d.name })}><Unlock className="mr-1 h-4 w-4" />Allow Edit</Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
            {tab === "department" ? (
              <select className="h-9 rounded-md border bg-background px-3 text-sm" value={deptId} onChange={(e) => setDeptId(e.target.value)} aria-label="Department">
                <option value={ALL}>All Departments (each on its own page)</option>
                {reports.map((r) => <option key={r.departmentId} value={r.departmentId}>{r.departmentName}</option>)}
              </select>
            ) : <CardTitle className="text-base">Consolidated Report - {label}</CardTitle>}
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={downloading || !docs.length} onClick={() => download("pdf")}><Download className="mr-1 h-4 w-4" />PDF</Button>
              <Button size="sm" variant="outline" disabled={downloading || !docs.length} onClick={() => download("docx")}><Download className="mr-1 h-4 w-4" />DOCX</Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-6">
            {!docs.length ? <p className="text-sm text-muted-foreground">No department has submitted the report for {label} yet.</p>
              : docs.map((d) => (
                <div key={d.subtitle} className="space-y-2">
                  {tab === "department" && <p className="font-semibold">{d.subtitle}</p>}
                  <Preview sections={d.sections} />
                </div>
              ))}
          </CardContent>
        </Card>
      )}

      {sectionsOpen && <SectionsDialog onClose={(saved) => { setSectionsOpen(false); if (saved) { setLoading(true); load(); } }} />}
      {preview && data && <PreviewDialog month={month} dept={preview} sections={data.sections} onClose={() => setPreview(null)} />}
      {reopen && <AllowEditDialog month={month} dept={reopen} onClose={(saved) => { setReopen(null); if (saved) { setLoading(true); load(); } }} />}
    </div>
  );
}

/** What the approved records give a department that has not submitted yet (the HOD's own points are not shown). */
function PreviewDialog({ month, dept, sections, onClose }: { month: string; dept: { id: string; name: string }; sections: MonthlyReportSection[]; onClose: () => void }) {
  const [points, setPoints] = useState<AutoPoint[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    fetch(`/api/college/monthly-reports/auto?month=${month}&departmentId=${dept.id}`)
      .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error); return d.points as AutoPoint[]; })
      .then((p) => { if (live) setPoints(p); })
      .catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [month, dept.id]);

  const found = sections
    .filter((s) => s.active)
    .map((s) => ({ title: s.title, groups: [{ points: (points ?? []).filter((p) => p.sectionId === s.id).map((p) => p.text) }] }))
    .filter((s) => s.groups[0].points.length > 0);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>Preview - {dept.name}, {monthLabel(month)}</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">Points from approved records so far. The HOD has not submitted this report.</p>
        {error ? <p className="text-sm text-destructive">{error}</p>
          : !points ? <Loader2 className="mx-auto h-6 w-6 animate-spin text-muted-foreground" />
            : <Preview sections={found} />}
      </DialogContent>
    </Dialog>
  );
}

function AllowEditDialog({ month, dept, onClose }: { month: string; dept: { id: string; name: string }; onClose: (saved: boolean) => void }) {
  const { toast } = useToast();
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      const res = await fetch(`/api/college/monthly-reports/${month}/${dept.id}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      toast({ title: "Report opened for editing." });
      onClose(true);
    } catch (e) {
      toast({ variant: "destructive", title: "Unable to open the report for editing.", description: (e as Error).message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose(false)}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Allow Edit - {dept.name}</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">The report goes back to draft so the HOD can correct it and submit it again. The HOD is told the reason.</p>
        <Textarea rows={3} value={reason} placeholder="Reason (for example, add the placement figures)" onChange={(e) => setReason(e.target.value)} />
        <DialogFooter>
          <Button variant="outline" onClick={() => onClose(false)}>Cancel</Button>
          <Button disabled={!reason.trim() || saving} onClick={save}>{saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Allow Edit</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SectionsDialog({ onClose }: { onClose: (saved: boolean) => void }) {
  const { toast } = useToast();
  const [list, setList] = useState<(MonthlyReportSection & { key: number })[] | null>(null);
  const [rev, setRev] = useState(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch("/api/college/monthly-reports/sections").then((r) => r.json()).then((d) => {
      setList((d.sections as MonthlyReportSection[]).filter((s) => s.active).map((s, i) => ({ ...s, key: i })));
      setRev(d.rev);
    }).catch(() => toast({ variant: "destructive", title: "Unable to load the sections." }));
  }, [toast]);

  const update = (i: number, patch: Partial<MonthlyReportSection>) => setList((l) => l!.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const move = (i: number, by: number) => setList((l) => {
    const next = [...l!];
    const [s] = next.splice(i, 1);
    next.splice(i + by, 0, s);
    return next;
  });

  async function save() {
    setSaving(true);
    try {
      const res = await fetch("/api/college/monthly-reports/sections", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sections: list!.map((s) => ({ id: s.id, title: s.title, hint: s.hint, active: s.active })), rev }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      toast({ title: "Sections saved." });
      onClose(true);
    } catch (e) {
      toast({ variant: "destructive", title: "Unable to save the sections.", description: (e as Error).message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose(false)}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>Manage Sections</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">HODs add points under these sections. Points already written under a removed section still show in their reports.</p>
        {!list ? <Loader2 className="mx-auto h-5 w-5 animate-spin" /> : (
          <div className="space-y-3">
            {list.map((s, i) => (
              <div key={s.key} className="space-y-2 rounded-md border p-3">
                <div className="flex items-center gap-1">
                  <Input value={s.title} placeholder="Section title" onChange={(e) => update(i, { title: e.target.value })} />
                  <Button variant="ghost" size="icon" aria-label="Move Up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
                  <Button variant="ghost" size="icon" aria-label="Move Down" disabled={i === list.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
                  <Button variant="ghost" size="icon" aria-label="Remove Section" onClick={() => setList((l) => l!.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
                </div>
                <Textarea rows={2} value={s.hint ?? ""} placeholder="Example point shown to HODs (optional)" onChange={(e) => update(i, { hint: e.target.value })} />
              </div>
            ))}
            <Button variant="outline" size="sm" onClick={() => setList((l) => [...l!, { id: "", title: "", hint: "", active: true, key: Date.now() }])}>
              <Plus className="mr-1 h-4 w-4" />Add Section
            </Button>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onClose(false)}>Cancel</Button>
          <Button disabled={!list || saving} onClick={save}>{saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
