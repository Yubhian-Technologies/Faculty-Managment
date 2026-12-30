"use client";

import { use, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, FileText, Upload } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/hooks/useToast";
import { buildCsvText, dmy, formatDateTime, stripLeadingZeros } from "@/lib/utils";
import { downloadCSV } from "@/lib/utils/csv";
import { api, errorText, rupees } from "@/components/examFees/client";
import { FeeDates, type SlabDraft } from "@/components/examFees/SlabsInput";
import type { ExamFeeNotification, ExamFeeSubject } from "@/types";
import type { ExamFeeDashboard as Dashboard } from "@/lib/examFees/dashboard";
import { ExamFeeDashboard } from "@/components/examFees/ExamFeeDashboard";

type Report = {
  rows: { studentId: string; rollNumber: string; name: string; branch: string; subjects: { subjectId: string; code: string; name: string; fee: number }[]; fine: number; amount: number; receipts: string[]; blocked: string | null; extraSubjectIds: string[] }[];
  unpaid: { rollNumber: string; name: string; branch: string }[];
  totals: { students: number; amount: number };
  dashboard: Dashboard | null;
  lastRemindedAt: string | null;
};

export default function ExamFeeNotificationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const url = `/api/college/exam-fees/notifications/${id}`;
  const [n, setN] = useState<ExamFeeNotification | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [subjects, setSubjects] = useState<ExamFeeSubject[]>([]);
  const [fees, setFees] = useState<Record<string, string>>({});
  const [allFee, setAllFee] = useState("");
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [declaration, setDeclaration] = useState("");
  const [lastDate, setLastDate] = useState("");
  const [examMonth, setExamMonth] = useState("");
  const [slabs, setSlabs] = useState<SlabDraft[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(() => api<{ notification: ExamFeeNotification; report: Report }>(url).then((d) => {
    const x = d.notification;
    setN(x); setReport(d.report); setSubjects(x.subjects); setTitle(x.title); setInstructions(x.instructions); setDeclaration(x.declaration ?? ""); setLastDate(x.lastDate); setExamMonth(x.examMonth);
    setSlabs(x.slabs.map((s) => ({ lastDate: s.lastDate, fine: String(s.fine) })));
    setFees(Object.fromEntries(x.subjects.map((s) => [s.subjectId, s.fee ? String(s.fee) : ""])));
  }).catch((e) => setError(errorText(e))), [url]);
  useEffect(() => { void load(); }, [load]);

  async function act(action: "save" | "refresh" | "publish" | "close" | "reopen", done: string) {
    setBusy(action);
    try {
      await api(url, "PATCH", {
        action,
        ...(action === "save" || action === "publish" ? {
          notification: { title, instructions, declaration, lastDate, examMonth, slabs: slabs.map((s) => ({ lastDate: s.lastDate, fine: Number(s.fine) })) },
          subjects: subjects.map((s) => ({ subjectId: s.subjectId, offered: s.offered, fee: Number(fees[s.subjectId] || 0) })),
        } : {}),
      });
      toast({ variant: "success", title: done });
      await load();
    } catch (e) { toast({ variant: "destructive", title: errorText(e) }); }
    finally { setBusy(""); }
  }

  async function uploadCircular(file: File) {
    if (file.type && file.type !== "application/pdf") { toast({ variant: "destructive", title: "Upload the circular as a PDF." }); return; }
    setBusy("circular");
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`${url}/circular`, { method: "POST", body: form });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to upload the circular.");
      toast({ variant: "success", title: n?.circular ? "Circular replaced." : "Circular attached." });
      await load();
    } catch (e) { toast({ variant: "destructive", title: errorText(e) }); }
    finally { setBusy(""); }
  }

  async function removeCircularFile() {
    if (!window.confirm("Remove the circular? Students will no longer see it on Exam Fees.")) return;
    setBusy("circular");
    try { await api(`${url}/circular`, "DELETE"); toast({ variant: "success", title: "Circular removed." }); await load(); }
    catch (e) { toast({ variant: "destructive", title: errorText(e) }); }
    finally { setBusy(""); }
  }

  async function remove() {
    if (!window.confirm("Delete this draft notification?")) return;
    try { await api(url, "DELETE"); router.push("/exam-cell/exam-fees"); }
    catch (e) { toast({ variant: "destructive", title: errorText(e) }); }
  }

  function exportCsv(kind: "paid" | "unpaid") {
    if (!report || !n) return;
    const csv = kind === "paid"
      ? buildCsvText(report.rows.filter((r) => r.subjects.length).map((r) => ({
          roll: r.rollNumber, name: r.name, branch: r.branch, subjects: r.subjects.map((s) => s.code).join(" "),
          count: String(r.subjects.length), fine: String(r.fine), amount: String(r.amount), receipts: r.receipts.join(" "),
        })), [
          { key: "roll", header: "Regd. No" }, { key: "name", header: "Name" }, { key: "branch", header: "Branch" }, { key: "subjects", header: "Subject Codes" },
          { key: "count", header: "Subjects" }, { key: "fine", header: "Late Fee" }, { key: "amount", header: "Amount" }, { key: "receipts", header: "Receipt Nos" },
        ])
      : buildCsvText(report.unpaid.map((r) => ({ roll: r.rollNumber, name: r.name, branch: r.branch })), [{ key: "roll", header: "Regd. No" }, { key: "name", header: "Name" }, { key: "branch", header: "Branch" }]);
    downloadCSV(csv, `exam-fee-${kind}-${n.title.replace(/[^A-Za-z0-9]+/g, "-")}.csv`);
  }

  if (error) return <p className="text-sm text-muted-foreground">{error}</p>;
  if (!n || !report) return <div className="h-64 animate-pulse rounded-lg bg-muted" />;
  const draft = n.status === "DRAFT";
  const monthLocked = n.paidSubjectIds.length > 0;
  const paidCount = (subjectId: string) => report.rows.filter((r) => r.subjects.some((s) => s.subjectId === subjectId)).length;

  return (
    <div className="space-y-4">
      <PageHeader title={n.title} backHref="/exam-cell/exam-fees"
        description={`${n.courseName} · Year ${n.year} · Semester ${n.semester} · ${draft ? "Draft" : n.status === "PUBLISHED" ? `Released ${n.publishedAt ? dmy(n.publishedAt.slice(0, 10)) : ""}` : "Closed"}`}
        actions={<div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void act("save", "Notification saved.")} loading={busy === "save"}>Save</Button>
          {draft && <Button onClick={() => void act("publish", "Notification released.")} loading={busy === "publish"}>Release to Students</Button>}
          {n.status === "PUBLISHED" && <Button variant="outline" onClick={() => void act("close", "Notification closed.")} loading={busy === "close"}>Close</Button>}
          {n.status === "CLOSED" && <Button variant="outline" onClick={() => void act("reopen", "Notification reopened.")} loading={busy === "reopen"}>Reopen</Button>}
          {draft && <Button variant="ghost" onClick={() => void remove()}>Delete Draft</Button>}
        </div>} />

      {report.dashboard && (
        <ExamFeeDashboard d={report.dashboard} title={n.title} open={n.status === "PUBLISHED"} remindUrl={`${url}/remind`}
          lastRemindedAt={report.lastRemindedAt} onReminded={load} />
      )}
      {report.dashboard && <h2 className="pt-2 text-lg font-semibold tracking-tight">Notification Settings</h2>}

      <Card><CardContent className="space-y-3 p-4">
        <div className="space-y-1"><Label htmlFor="ef-title">Title</Label><Input id="ef-title" value={title} onChange={(e) => setTitle(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="ef-note">Instructions</Label><Textarea id="ef-note" value={instructions} onChange={(e) => setInstructions(e.target.value)} /></div>
        <div className="space-y-1">
          <Label htmlFor="ef-declaration">Declaration</Label>
          <Textarea id="ef-declaration" value={declaration} maxLength={1000} placeholder="e.g. I declare that the subjects I have selected are correct and that the fee paid is not refundable." onChange={(e) => setDeclaration(e.target.value)} />
          <p className="text-xs text-muted-foreground">Students must tick this text before they can pay. Leave it empty for no declaration. A change applies to payments from now on.</p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="ef-month">Exam Month</Label>
          <Input id="ef-month" type="month" className="w-48" value={examMonth} disabled={!draft && monthLocked} onChange={(e) => setExamMonth(e.target.value)} />
          <p className="text-xs text-muted-foreground">{!draft && monthLocked ? "Students have already paid, so the exam month can't change." : "Shown on the students' alert, the payment and the receipt. Students are told when it changes after release."}</p>
        </div>
        <FeeDates lastDate={lastDate} slabs={slabs} onChange={(d, s) => { setLastDate(d); setSlabs(s); }} />
      </CardContent></Card>

      <Card>
        <CardHeader>
          <CardTitle>Circular</CardTitle>
          <CardDescription>The printed notification (PDF). Students of this notification open it from Exam Fees with View Circular.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          {n.circular ? (
            <>
              <a href={n.circular.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-0 items-center gap-2 text-sm font-medium text-primary hover:underline">
                <FileText className="h-4 w-4 shrink-0" /><span className="truncate">{n.circular.name}</span>
              </a>
              <span className="text-xs text-muted-foreground">Attached {formatDateTime(new Date(n.circular.uploadedAt))} by {n.circular.uploadedByName}</span>
            </>
          ) : <span className="text-sm text-muted-foreground">No circular attached.</span>}
          <label className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-sm font-medium hover:bg-muted ${busy === "circular" ? "pointer-events-none opacity-60" : ""}`}>
            <Upload className="h-4 w-4" />{busy === "circular" ? "Uploading..." : n.circular ? "Replace PDF" : "Upload PDF"}
            <input type="file" accept="application/pdf,.pdf" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void uploadCircular(f); }} />
          </label>
          {n.circular && <Button variant="ghost" size="sm" disabled={busy === "circular"} onClick={() => void removeCircularFile()}>Remove</Button>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Subject Fees</CardTitle>
          <CardDescription>A subject without a fee, or unticked, is not shown to students. A fee can&apos;t change once someone has paid it.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1"><Label htmlFor="ef-all">Same Fee for All (₹)</Label><Input id="ef-all" className="w-32" inputMode="numeric" value={allFee} onChange={(e) => setAllFee(stripLeadingZeros(e.target.value.replace(/\D/g, "")))} /></div>
            <Button variant="outline" disabled={!allFee} onClick={() => setFees((cur) => ({ ...cur, ...Object.fromEntries(subjects.filter((s) => s.offered && !n.paidSubjectIds.includes(s.subjectId)).map((s) => [s.subjectId, allFee])) }))}>Apply</Button>
            <Button variant="ghost" onClick={() => void act("refresh", "Subject list updated.")} loading={busy === "refresh"}>Refresh Subject List</Button>
          </div>
          {subjects.length === 0 && <p className="text-sm text-muted-foreground">No subjects found. Check the curriculum or the published results for this semester, then refresh.</p>}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-muted-foreground"><th className="p-2">Exam</th><th className="p-2">Code</th><th className="p-2">Subject</th><th className="p-2">Branches</th><th className="p-2">Paid By</th><th className="p-2">Fee (₹)</th></tr></thead>
              <tbody>
                {subjects.map((s) => {
                  const locked = n.paidSubjectIds.includes(s.subjectId);
                  return (
                    <tr key={s.subjectId} className="border-b">
                      <td className="p-2"><Checkbox checked={s.offered} disabled={locked} aria-label={`Fee for ${s.name}`} onCheckedChange={(v) => setSubjects((cur) => cur.map((x) => (x.subjectId === s.subjectId ? { ...x, offered: !!v } : x)))} /></td>
                      <td className="p-2">{s.code}</td>
                      <td className="p-2">{s.name}{s.elective && <span className="ml-1 text-xs text-muted-foreground">({s.elective === "OPEN" ? "Open Elective" : "Professional Elective"})</span>}</td>
                      <td className="p-2 text-xs text-muted-foreground">{s.branches.join(", ")}</td>
                      <td className="p-2">{paidCount(s.subjectId)}</td>
                      <td className="p-2"><Input className="w-28" inputMode="numeric" disabled={locked || !s.offered} value={fees[s.subjectId] ?? ""} onChange={(e) => setFees((cur) => ({ ...cur, [s.subjectId]: stripLeadingZeros(e.target.value.replace(/\D/g, "")) }))} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {!draft && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Payments</CardTitle>
              <CardDescription>{report.totals.students} students · {rupees(report.totals.amount)} collected{n.examType === "REGULAR" ? ` · ${report.unpaid.length} not yet paid` : ""}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => exportCsv("paid")}><Download className="mr-1 h-4 w-4" />Export Paid</Button>
                {n.examType === "REGULAR" && <Button variant="outline" size="sm" onClick={() => exportCsv("unpaid")}><Download className="mr-1 h-4 w-4" />Export Not Paid</Button>}
              </div>
              {report.rows.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="border-b text-left text-muted-foreground"><th className="p-2">Regd. No</th><th className="p-2">Name</th><th className="p-2">Branch</th><th className="p-2">Subjects</th><th className="p-2">Amount</th><th className="p-2">Receipts</th></tr></thead>
                    <tbody>{report.rows.map((r) => (
                      <tr key={r.studentId} className="border-b">
                        <td className="p-2">{r.rollNumber}</td><td className="p-2">{r.name}{r.blocked && <span className="ml-1 text-xs text-destructive">Blocked: {r.blocked}</span>}</td>
                        <td className="p-2">{r.branch}</td><td className="p-2">{r.subjects.map((s) => s.code).join(", ")}</td>
                        <td className="p-2">{rupees(r.amount)}</td><td className="p-2 text-xs">{r.receipts.join(", ")}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
          <StudentActions url={url} subjects={n.subjects} rows={report.rows} onDone={load} />
        </>
      )}
    </div>
  );
}

function StudentActions({ url, subjects, rows, onDone }: { url: string; subjects: ExamFeeSubject[]; rows: Report["rows"]; onDone: () => Promise<void> }) {
  const [roll, setRoll] = useState("");
  const [reason, setReason] = useState("");
  const [ticked, setTicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const row = rows.find((r) => r.rollNumber.toUpperCase() === roll.trim().toUpperCase());

  async function run(body: Record<string, unknown>, done: string) {
    setBusy(true);
    try {
      await api(`${url}/students`, "POST", { rollNumber: roll, ...body });
      toast({ variant: "success", title: done });
      await onDone();
    } catch (e) { toast({ variant: "destructive", title: errorText(e) }); }
    finally { setBusy(false); }
  }

  return (
    <Card>
      <CardHeader><CardTitle>One Student</CardTitle><CardDescription>Block or allow payment, or add subjects the lists don&apos;t give this student.</CardDescription></CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1"><Label htmlFor="ef-roll">Regd. No</Label><Input id="ef-roll" value={roll} onChange={(e) => { setRoll(e.target.value); setTicked([]); }} /></div>
          <div className="space-y-1"><Label htmlFor="ef-reason">Reason (to block or remove)</Label><Input id="ef-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" disabled={!roll || busy} onClick={() => void run({ action: "BLOCK", reason }, "Student blocked.")}>Block</Button>
          <Button variant="outline" size="sm" disabled={!roll || busy} onClick={() => void run({ action: "UNBLOCK" }, "Student unblocked.")}>Unblock</Button>
        </div>
        <div className="space-y-2">
          <Label>Add Subjects for This Student</Label>
          <div className="grid max-h-48 gap-1 overflow-y-auto sm:grid-cols-2">
            {subjects.filter((s) => s.offered && s.fee > 0).map((s) => (
              <label key={s.subjectId} className="flex items-center gap-2 text-sm">
                <Checkbox checked={ticked.includes(s.subjectId)} onCheckedChange={(v) => setTicked((cur) => (v ? [...cur, s.subjectId] : cur.filter((x) => x !== s.subjectId)))} />{s.code} {s.name}
              </label>
            ))}
          </div>
          <Button size="sm" variant="outline" disabled={!roll || busy} onClick={() => void run({ action: "ADD", subjectIds: [...new Set([...(row?.extraSubjectIds ?? []), ...ticked])] }, "Subjects added.")}>Add Ticked Subjects</Button>
        </div>
        {!!row?.subjects.length && (
          <div className="space-y-1">
            <Label>Paid Subjects (remove one only after its refund)</Label>
            {row.subjects.map((s) => (
              <div key={s.subjectId} className="flex items-center justify-between gap-2 text-sm">
                <span>{s.code} {s.name} · {rupees(s.fee)}</span>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run({ action: "REMOVE", subjectId: s.subjectId, reason }, "Subject removed.")}>Remove</Button>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
