"use client";

import { useCallback, useEffect, useState } from "react";
import { FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { useCollegeInfo } from "@/hooks/useCollegeInfo";
import { downloadMultiTableXlsx } from "@/lib/attendance/tableExport";
import { EXAM_HEADER_STYLE, examHeaderHTML } from "@/lib/pdf/examHeader";
import { renderHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { escapeHtml } from "@/lib/timetable/facultyTimetablePdf";
import { istDateKey } from "@/lib/attendance/istTime";
import { dmy } from "@/lib/utils";
import type { DayReport } from "@/lib/dayReport/model";

// College Office > Students > Day Report: everything done on one day, with Excel and PDF downloads.
export function DayReportPanel() {
  const { collegeInfo } = useCollegeInfo();
  const [date, setDate] = useState(() => istDateKey());
  const [report, setReport] = useState<DayReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (day: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/college/day-report?date=${encodeURIComponent(day)}`, { cache: "no-store" });
      const json = (await res.json()) as DayReport & { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to load the day report.");
      setReport(json);
    } catch (err) {
      setReport(null);
      setError(err instanceof Error ? err.message : "Unable to load the day report.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(istDateKey()); }, [load]);

  const title = report ? `Day Report - ${dmy(report.date)}` : "Day Report";
  const college = collegeInfo?.name ? { name: collegeInfo.name, address: collegeInfo.address, phone: collegeInfo.phone, logoUrl: collegeInfo.logoUrl } : undefined;

  async function downloadExcel() {
    if (!report) return;
    try {
      await downloadMultiTableXlsx({
        title,
        subtitle: report.summary.map((s) => `${s.label}: ${s.value}`).join("  |  "),
        college,
        sheetName: "Day Report",
        landscape: true,
        sections: report.sections.map((s) => ({ heading: s.title, notes: s.note ? [s.note] : undefined, headers: s.headers, rows: s.rows, leftCols: s.headers.map((_, i) => i) })),
      }, `Day-Report-${report.date}.xlsx`);
    } catch {
      toast({ variant: "destructive", title: "Unable to download the Excel file. Try again." });
    }
  }

  async function downloadPdf() {
    if (!report) return;
    try {
      const cell = "border:1px solid #444;padding:4px 6px;text-align:left;vertical-align:top";
      const tiles = report.summary.map((s) => `<td style="${cell};text-align:center"><div style="font-size:10px;color:#444">${escapeHtml(s.label)}</div><div style="font-size:15px;font-weight:bold">${escapeHtml(s.value)}</div></td>`).join("");
      const body = report.sections.map((s) => `
        <h3 style="margin:16px 0 2px;font-size:13px">${escapeHtml(s.title)}</h3>
        ${s.note ? `<p style="margin:0 0 4px;font-size:10px;color:#444">${escapeHtml(s.note)}</p>` : ""}
        ${s.rows.length === 0 ? "" : `<table style="width:100%;border-collapse:collapse;font-size:10px">
          <thead><tr>${s.headers.map((h) => `<th style="${cell};background:#eee">${escapeHtml(h)}</th>`).join("")}</tr></thead>
          <tbody>${s.rows.map((r) => `<tr>${r.map((v) => `<td style="${cell}">${escapeHtml(String(v ?? ""))}</td>`).join("")}</tr>`).join("")}</tbody>
        </table>`}`).join("");
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>${college ? `<style>${EXAM_HEADER_STYLE}</style>` : ""}</head>
        <body style="font-family:Arial,sans-serif;padding:24px;color:#000;width:297mm;box-sizing:border-box">
          ${college ? examHeaderHTML({ college: { name: college.name, logoUrl: college.logoUrl }, title }) : `<h2 style="margin:0">${escapeHtml(title)}</h2>`}
          <table style="width:100%;border-collapse:collapse;margin:10px 0"><tr>${tiles}</tr></table>
          ${body}
          ${report.truncated ? `<p style="font-size:10px;color:#a00">This day had more logged actions than one report holds; only the earliest are listed.</p>` : ""}
        </body></html>`;
      await renderHtmlToPdf(html, `Day-Report-${report.date}.pdf`, { landscape: true, pageNumbers: true });
    } catch {
      toast({ variant: "destructive", title: "Unable to download the PDF. Try again." });
    }
  }

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void load(date); }}>
          <div className="space-y-2">
            <Label htmlFor="day-report-date">Date</Label>
            <Input id="day-report-date" type="date" value={date} max={istDateKey()} onChange={(e) => setDate(e.target.value)} className="w-48" />
          </div>
          <Button type="submit" loading={loading} disabled={!date}>Load</Button>
          <div className="ml-auto flex gap-2">
            <Button type="button" variant="outline" onClick={() => void downloadExcel()} disabled={!report || loading}><FileSpreadsheet className="size-4" />Excel</Button>
            <Button type="button" variant="outline" onClick={() => void downloadPdf()} disabled={!report || loading}><FileText className="size-4" />PDF</Button>
          </div>
        </form>
      </Card>

      {loading && !report ? (
        <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Loading the day report…</div>
      ) : error ? (
        <Card className="p-6 text-center text-sm text-destructive">{error}</Card>
      ) : report ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {report.summary.map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={() => document.getElementById(`day-report-${s.section}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
                className="rounded-lg border bg-card p-3 text-left transition-colors hover:border-primary/50 hover:bg-muted/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
              >
                <p className="text-xs text-muted-foreground">{s.label}</p>
                <p className="text-xl font-semibold tabular-nums">{s.value}</p>
              </button>
            ))}
          </div>
          {report.truncated && (
            <p className="text-sm text-amber-700">This day had more logged actions than one report holds. Only the earliest are listed.</p>
          )}
          {report.sections.map((s) => (
            <Card key={s.key} id={`day-report-${s.key}`} className="scroll-mt-20 overflow-hidden">
              <div className="border-b bg-muted/50 px-4 py-3">
                <h2 className="text-base font-medium">{s.title}</h2>
                {s.note && <p className="text-xs text-muted-foreground">{s.note}</p>}
              </div>
              {s.rows.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/30 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <tr>{s.headers.map((h) => <th key={h} className="whitespace-nowrap px-3 py-2 font-medium">{h}</th>)}</tr>
                    </thead>
                    <tbody className="divide-y">
                      {s.rows.map((r, i) => (
                        <tr key={i} className="hover:bg-muted/30">
                          {r.map((v, j) => <td key={j} className={`px-3 py-2 ${typeof v === "number" ? "tabular-nums" : ""}`}>{typeof v === "number" && s.headers[j]?.startsWith("Amount") ? v.toLocaleString("en-IN") : v}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          ))}
        </>
      ) : null}
    </div>
  );
}
