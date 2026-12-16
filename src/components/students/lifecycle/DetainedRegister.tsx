"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileDown, FileSpreadsheet, LogOut, Search, UserMinus, UserPlus, Users } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { useCollegeInfo } from "@/hooks/useCollegeInfo";
import { downloadTablePdf, downloadTableXlsx, type TableExport } from "@/lib/attendance/tableExport";
import { dmy } from "@/lib/utils";
import type { RegisterRow, RegisterTab } from "@/lib/students/lifecycleRegister";
import { DetainStudentsDialog } from "./DetainStudentsDialog";
import { PlaceStudentsDialog } from "./PlaceStudentsDialog";
import { semLabel } from "@/lib/academic/format";

// Detained & Discontinued register (HOD: own departments; College Office; Principal / VP): who is detained and
// waiting to be placed, who is repeating, who left the college and who was taken back - with bulk Detain, Place,
// Take Out of Section and Reinstate. Every action goes through api/college/students/lifecycle (bulk) / [id]/lifecycle.

const TABS: { key: RegisterTab; label: string; hint: string }[] = [
  { key: "TO_PLACE", label: "Detained - To Be Placed", hint: "Detained students stay in their section until the Class-Work End of the semester they were detained in, then leave its class list until placed in a junior batch." },
  { key: "REPEATING", label: "Repeating", hint: "Detained students placed in a junior batch, repeating the semester they missed." },
  { key: "DISCONTINUED", label: "Discontinued", hint: "Students who left the college. Their records are kept; they are in no class and their login is off." },
  { key: "REINSTATED", label: "Reinstated", hint: "Discontinued students taken back by the Principal." },
];

const selectClass = "h-9 rounded-md border bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30";
const money = (n: number) => `₹${n.toLocaleString("en-IN")}`;

async function getRegister(): Promise<{ rows: RegisterRow[]; canReinstate: boolean }> {
  const r = await fetch("/api/college/students/lifecycle/register", { cache: "no-store" });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error ?? "Unable to load the register.");
  return d as { rows: RegisterRow[]; canReinstate: boolean };
}

function standing(r: RegisterRow): string {
  if (r.tab !== "TO_PLACE") return "";
  if (!r.stillInSection) return "Out of section";
  return r.inSectionUntil ? `In section until ${dmy(r.inSectionUntil)}` : "In section (Class-Work End not set)";
}

export function DetainedRegister({ showTotal = false }: {
  /** A one-line total above the cards, like the Graduated tab's, for when the register is a Students tab. */
  showTotal?: boolean;
} = {}) {
  const qc = useQueryClient();
  const { collegeInfo } = useCollegeInfo();
  const q = useQuery({ queryKey: ["lifecycle-register"], queryFn: getRegister });
  const [tab, setTab] = useState<RegisterTab>("TO_PLACE");
  const [search, setSearch] = useState("");
  const [dept, setDept] = useState("");
  const [year, setYear] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<null | "DETAIN" | "PLACE" | "LEAVE" | "REINSTATE" | "REMOVE">(null);
  const [removeRow, setRemoveRow] = useState<RegisterRow | null>(null);
  const [removeMany, setRemoveMany] = useState(false);
  const [reinstateRow, setReinstateRow] = useState<RegisterRow | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const all = useMemo(() => q.data?.rows ?? [], [q.data]);
  const departments = useMemo(() => Array.from(new Set(all.map((r) => r.department).filter(Boolean))).sort(), [all]);
  const years = useMemo(() => Array.from(new Set(all.map((r) => r.year).filter(Boolean))).sort((a, b) => a - b), [all]);
  const counts = useMemo(() => {
    const m: Record<RegisterTab, number> = { TO_PLACE: 0, REPEATING: 0, DISCONTINUED: 0, REINSTATED: 0 };
    for (const r of all) m[r.tab]++;
    return m;
  }, [all]);
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return all.filter((r) => r.tab === tab
      && (!dept || r.department === dept)
      && (!year || r.year === Number(year))
      && (!s || `${r.rollNumber} ${r.name}`.toLowerCase().includes(s)));
  }, [all, tab, dept, year, search]);
  const selected = rows.filter((r) => picked.has(r.id));
  const inSectionSelected = selected.filter((r) => r.stillInSection);

  function refresh() {
    setPicked(new Set());
    void qc.invalidateQueries({ queryKey: ["lifecycle-register"] });
  }
  function toggle(id: string) {
    setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }
  function switchTab(t: RegisterTab) { setTab(t); setPicked(new Set()); }

  async function leaveSection() {
    setBusy(true);
    try {
      const res = await fetch("/api/college/students/lifecycle/bulk", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "LEAVE_SECTION", rows: inSectionSelected.map((r) => ({ studentId: r.id })) }),
      });
      const d = await res.json() as { error?: string; done?: number; results?: { ok: boolean; error?: string }[] };
      if (!res.ok) throw new Error(d.error ?? "Unable to take the students out of their section.");
      const refused = (d.results ?? []).filter((x) => !x.ok);
      toast({ title: `${d.done ?? 0} student${d.done === 1 ? "" : "s"} taken out of the section.`, description: refused.length ? `${refused.length} not changed: ${refused[0].error}` : undefined, variant: refused.length ? "destructive" : "success" });
      setDialog(null);
      refresh();
    } catch (e) {
      toast({ variant: "destructive", title: "Unable to take the students out of their section.", description: (e as Error).message });
    } finally { setBusy(false); }
  }

  async function reinstate() {
    if (!reinstateRow) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/college/students/${reinstateRow.id}/lifecycle`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "REINSTATE", reason }),
      });
      const d = await res.json() as { error?: string; warning?: string };
      if (!res.ok) throw new Error(d.error ?? "Unable to reinstate the student.");
      toast({ title: "Student reinstated.", description: d.warning ?? "Place them in a section from the Students page.", variant: d.warning ? "destructive" : "success" });
      setReinstateRow(null); setReason("");
      refresh();
    } catch (e) {
      toast({ variant: "destructive", title: "Unable to reinstate the student.", description: (e as Error).message });
    } finally { setBusy(false); }
  }

  async function removeFromRegister() {
    if (!removeRow && !removeMany) return;
    setBusy(true);
    try {
      const res = removeMany
        ? await fetch("/api/college/students/lifecycle/bulk", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "REMOVE", rows: selected.map((r) => ({ studentId: r.id })) }),
        })
        : await fetch(`/api/college/students/${removeRow!.id}/lifecycle`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "REMOVE" }),
        });
      const d = await res.json() as { error?: string; warning?: string; done?: number; results?: { ok: boolean; error?: string; warning?: string }[] };
      if (!res.ok) throw new Error(d.error ?? "Unable to remove the student from the register.");
      const refused = (d.results ?? []).filter((x) => !x.ok);
      const warned = (d.results ?? []).find((x) => x.ok && x.warning)?.warning ?? d.warning;
      toast({
        title: removeMany ? `${d.done ?? 0} student${d.done === 1 ? "" : "s"} removed from the register.` : "Removed from the register.",
        description: refused.length ? `${refused.length} not changed: ${refused[0].error}` : warned ?? "The student is back as before, with no record of it.",
        variant: refused.length || warned ? "destructive" : "success",
      });
      setDialog(null); setRemoveRow(null); setRemoveMany(false);
      if (removeMany) setPicked(new Set());
      refresh();
    } catch (e) {
      toast({ variant: "destructive", title: "Unable to remove the student from the register.", description: (e as Error).message });
    } finally { setBusy(false); }
  }

  function exportTable(): TableExport {
    const t = TABS.find((x) => x.key === tab)!;
    const base = ["Regd. No", "Name", "Department", "Year"];
    const headers = tab === "TO_PLACE" ? [...base, "From Section", "Batch", "Reason", "Detained On", "Standing"]
      : tab === "REPEATING" ? [...base, "Section Now", "Batch Now", "Earlier Section", "Earlier Batch", "Reason", "Placed On"]
      : tab === "DISCONTINUED" ? [...base, "Last Section", "Reason", "Discontinued On", "Fee Balance"]
      : [...base, "Section Now", "Reason (Discontinued)", "Reinstated On"];
    const body = rows.map((r) => {
      const b = [r.rollNumber, r.name, r.department, r.year];
      if (tab === "TO_PLACE") return [...b, r.fromSection, r.batch, r.reason, r.date, standing(r)];
      if (tab === "REPEATING") return [...b, r.section, r.batch, r.fromSection, r.fromBatch, r.reason, r.placedOn];
      if (tab === "DISCONTINUED") return [...b, r.fromSection, r.reason, r.date, r.feeBalance ? money(r.feeBalance) : "-"];
      return [...b, r.section || "Not placed", r.reason, r.reinstatedOn];
    });
    const filters = [dept, year ? `Year ${year}` : ""].filter(Boolean).join(" · ");
    return { title: t.label, subtitle: filters || undefined, headers, rows: body, college: collegeInfo?.name ? { name: collegeInfo.name, logoUrl: collegeInfo.logoUrl } : undefined };
  }
  async function download(kind: "xlsx" | "pdf") {
    try {
      const file = `${TABS.find((x) => x.key === tab)!.label.replace(/[^A-Za-z]+/g, "-")}`;
      if (kind === "pdf") await downloadTablePdf(exportTable(), file); else await downloadTableXlsx(exportTable(), file);
    } catch (e) {
      toast({ variant: "destructive", title: "Unable to download the list.", description: (e as Error).message });
    }
  }

  const hint = TABS.find((x) => x.key === tab)!.hint;
  const selectable = tab === "TO_PLACE";

  return (
    <div className="space-y-4">
      {showTotal && (
        <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <UserMinus className="h-4 w-4" />
          <span><strong className="text-foreground">{q.isLoading ? "-" : counts.TO_PLACE + counts.REPEATING + counts.DISCONTINUED}</strong> detained &amp; discontinued total</span>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {TABS.map((t) => (
          <button key={t.key} type="button" onClick={() => switchTab(t.key)}
            className={`rounded-lg border p-3 text-left transition-colors ${tab === t.key ? "border-primary bg-primary/5" : "hover:bg-muted/50"}`}>
            <div className="text-xs text-muted-foreground">{t.label}</div>
            <div className="text-2xl font-semibold tabular-nums">{q.isLoading ? "-" : counts[t.key]}</div>
          </button>
        ))}
      </div>

      <Card>
        <CardContent className="space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-end gap-2">
            <div className="relative min-w-[14rem] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-9" placeholder="Search by Regd. No or name" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <select aria-label="Department" className={selectClass} value={dept} onChange={(e) => setDept(e.target.value)}>
              <option value="">All Departments</option>
              {departments.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
            <select aria-label="Year" className={selectClass} value={year} onChange={(e) => setYear(e.target.value)}>
              <option value="">All Years</option>
              {years.map((y) => <option key={y} value={y}>Year {y}</option>)}
            </select>
            <Button variant="outline" size="sm" className="h-9" onClick={() => void download("xlsx")} disabled={rows.length === 0}><FileSpreadsheet className="mr-1.5 h-3.5 w-3.5" />Excel</Button>
            <Button variant="outline" size="sm" className="h-9" onClick={() => void download("pdf")} disabled={rows.length === 0}><FileDown className="mr-1.5 h-3.5 w-3.5" />PDF</Button>
            <Button size="sm" className="h-9" onClick={() => setDialog("DETAIN")}><UserMinus className="mr-1.5 h-3.5 w-3.5" />Detain Students</Button>
          </div>
          <p className="text-sm text-muted-foreground">{hint}</p>

          {selectable && selected.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
              <span className="font-medium">{selected.length} selected</span>
              <Button size="sm" variant="outline" onClick={() => setDialog("PLACE")}><UserPlus className="mr-1.5 h-3.5 w-3.5" />Place in Junior Batch</Button>
              {inSectionSelected.length > 0 && (
                <Button size="sm" variant="outline" onClick={() => setDialog("LEAVE")}><LogOut className="mr-1.5 h-3.5 w-3.5" />Take Out of Section Now ({inSectionSelected.length})</Button>
              )}
              <Button size="sm" variant="outline" onClick={() => { setRemoveRow(null); setRemoveMany(true); setDialog("REMOVE"); }}>Remove from Register ({selected.length})</Button>
              <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>Clear</Button>
            </div>
          )}

          {q.isLoading ? <p className="text-sm text-muted-foreground">Loading the register...</p>
            : q.isError ? <p className="text-sm text-destructive">{(q.error as Error).message}</p>
            : rows.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-10 text-center text-sm text-muted-foreground">
                <Users className="h-8 w-8" />No students here{search || dept || year ? " for these filters" : ""}.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                    <tr>
                      {selectable && (
                        <th className="w-10 px-3 py-2">
                          <input type="checkbox" aria-label="Select all" checked={rows.length > 0 && rows.every((r) => picked.has(r.id))}
                            onChange={(e) => setPicked(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())} />
                        </th>
                      )}
                      <th className="px-3 py-2 font-medium">Regd. No</th>
                      <th className="px-3 py-2 font-medium">Name</th>
                      <th className="px-3 py-2 font-medium">Department</th>
                      <th className="px-3 py-2 font-medium">Year</th>
                      {tab === "TO_PLACE" && <><th className="px-3 py-2 font-medium">From Section</th><th className="px-3 py-2 font-medium">Batch</th><th className="px-3 py-2 font-medium">Reason</th><th className="px-3 py-2 font-medium">Detained On</th><th className="px-3 py-2 font-medium">Semester Missed</th><th className="px-3 py-2 font-medium">Standing</th><th className="px-3 py-2" /></>}
                      {tab === "REPEATING" && <><th className="px-3 py-2 font-medium">Section Now</th><th className="px-3 py-2 font-medium">Earlier</th><th className="px-3 py-2 font-medium">Reason</th><th className="px-3 py-2 font-medium">Placed On</th></>}
                      {tab === "DISCONTINUED" && <><th className="px-3 py-2 font-medium">Last Section</th><th className="px-3 py-2 font-medium">Reason</th><th className="px-3 py-2 font-medium">Discontinued On</th><th className="px-3 py-2 text-right font-medium">Fee Balance</th>{q.data?.canReinstate && <><th className="px-3 py-2" /><th className="px-3 py-2" /></>}</>}
                      {tab === "REINSTATED" && <><th className="px-3 py-2 font-medium">Section Now</th><th className="px-3 py-2 font-medium">Reason (Discontinued)</th><th className="px-3 py-2 font-medium">Reinstated On</th></>}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {rows.map((r) => (
                      <tr key={r.id} className={picked.has(r.id) ? "bg-primary/5" : undefined}>
                        {selectable && <td className="px-3 py-2"><input type="checkbox" aria-label={`Select ${r.name}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} /></td>}
                        <td className="px-3 py-2 tabular-nums">{r.rollNumber || "-"}</td>
                        <td className="px-3 py-2 font-medium">{r.name}</td>
                        <td className="px-3 py-2">{r.department}</td>
                        <td className="px-3 py-2">{r.year}</td>
                        {tab === "TO_PLACE" && <>
                          <td className="px-3 py-2">{r.fromSection || "-"}</td>
                          <td className="px-3 py-2">{r.batch || "-"}</td>
                          <td className="max-w-[16rem] px-3 py-2 text-muted-foreground">{r.reason || "-"}</td>
                          <td className="px-3 py-2">{r.date ? dmy(r.date) : "-"}</td>
                          <td className="px-3 py-2">{r.detainedSemester ? `Semester ${semLabel(r.detainedSemester, r.year)}` : "-"}</td>
                          <td className="px-3 py-2">{r.stillInSection ? <Badge variant="outline">{standing(r)}</Badge> : <Badge variant="secondary">Out of Section</Badge>}</td>
                          <td className="px-3 py-2 text-right"><Button size="sm" variant="ghost" onClick={() => { setRemoveRow(r); setDialog("REMOVE"); }}>Remove</Button></td>
                        </>}
                        {tab === "REPEATING" && <>
                          <td className="px-3 py-2">{r.section}{r.batch ? <span className="text-muted-foreground"> · {r.batch}</span> : null}</td>
                          <td className="px-3 py-2 text-muted-foreground">{[r.fromSection, r.fromBatch].filter(Boolean).join(" · ") || "-"}</td>
                          <td className="max-w-[16rem] px-3 py-2 text-muted-foreground">{r.reason || "-"}</td>
                          <td className="px-3 py-2">{r.placedOn ? dmy(r.placedOn) : "-"}</td>
                        </>}
                        {tab === "DISCONTINUED" && <>
                          <td className="px-3 py-2">{r.fromSection || "-"}</td>
                          <td className="max-w-[16rem] px-3 py-2 text-muted-foreground">{r.reason || "-"}</td>
                          <td className="px-3 py-2">{r.date ? dmy(r.date) : "-"}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{r.feeBalance ? <span className="font-medium text-destructive">{money(r.feeBalance)} due</span> : "-"}</td>
                          {q.data?.canReinstate && <td className="px-3 py-2 text-right"><Button size="sm" variant="outline" onClick={() => { setReinstateRow(r); setDialog("REINSTATE"); }}>Reinstate</Button></td>}
                          {q.data?.canReinstate && <td className="px-3 py-2 text-right"><Button size="sm" variant="ghost" onClick={() => { setRemoveRow(r); setDialog("REMOVE"); }}>Remove</Button></td>}
                        </>}
                        {tab === "REINSTATED" && <>
                          <td className="px-3 py-2">{r.section || <span className="text-muted-foreground">Not placed</span>}</td>
                          <td className="max-w-[16rem] px-3 py-2 text-muted-foreground">{r.reason || "-"}</td>
                          <td className="px-3 py-2">{r.reinstatedOn ? dmy(r.reinstatedOn) : "-"}</td>
                        </>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
        </CardContent>
      </Card>

      <DetainStudentsDialog open={dialog === "DETAIN"} onClose={() => setDialog(null)} onDone={refresh} />
      <PlaceStudentsDialog open={dialog === "PLACE"} students={selected} onClose={() => setDialog(null)} onDone={refresh} />

      <Dialog open={dialog === "LEAVE"} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Take Out of Section Now</DialogTitle>
            <DialogDescription>
              {inSectionSelected.length} detained student{inSectionSelected.length === 1 ? "" : "s"} will leave their section today instead of after the Class-Work End: no more attendance, marks sheets or section strength there. Everything already recorded is kept.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)} disabled={busy}>Cancel</Button>
            <Button onClick={() => void leaveSection()} loading={busy}>Take Out of Section</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === "REMOVE"} onOpenChange={(o) => { if (!o) { setDialog(null); setRemoveRow(null); setRemoveMany(false); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove from Register</DialogTitle>
            <DialogDescription>
              {removeMany
                ? `${selected.length} detained student${selected.length === 1 ? "" : "s"} will be taken back exactly as before: the detention, its reason and date are erased and, if they have already left it, their section is restored.`
                : removeRow?.tab === "DISCONTINUED"
                ? `${removeRow?.name} will be taken back exactly as before: the discontinuation, its reason and date are erased, their last section is restored and their login switched on.`
                : `${removeRow?.name} will be taken back exactly as before: the detention, its reason and date are erased and, if they have already left it, their section is restored.`}
              {" "}No record of it is kept here (the audit log still notes the removal). Use this to correct a mistake; to take back a genuine discontinuation, use Reinstate.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setDialog(null); setRemoveRow(null); setRemoveMany(false); }} disabled={busy}>Cancel</Button>
            <Button variant="destructive" onClick={() => void removeFromRegister()} loading={busy}>Remove</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === "REINSTATE"} onOpenChange={(o) => { if (!o) { setDialog(null); setReinstateRow(null); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reinstate Student</DialogTitle>
            <DialogDescription>
              {reinstateRow?.name} will be back on the rolls (not in a section yet) and their login switched on.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <label htmlFor="reinstate-reason" className="text-sm font-medium">Reason</label>
            <Textarea id="reinstate-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setDialog(null); setReinstateRow(null); }} disabled={busy}>Cancel</Button>
            <Button onClick={() => void reinstate()} loading={busy}>Reinstate</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
