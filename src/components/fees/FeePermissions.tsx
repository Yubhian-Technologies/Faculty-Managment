"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Download, History, Pencil, Plus, Search } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getJson } from "@/components/dashboard/DashboardParts";
import { toast } from "@/hooks/useToast";
import { ReleaseBadge } from "./ReleaseStatus";
import { useAppliedFilters } from "@/hooks/useAppliedFilters";
import { LoadButton } from "@/components/shared/LoadButton";
import { RELEASE_LABEL, type ReleaseState } from "@/lib/fees/rules";
import { cn, dmy, formatDateTime } from "@/lib/utils";
import { downloadTableXlsx } from "@/lib/attendance/tableExport";
import { PERMISSION_REASONS, SPLIT_PARTS, statusLabelOf } from "@/lib/fees/permission";
import type { FeePermission, FeePermissionKind, FeePermissionReason, FeePermissionStatus } from "@/types/fees";
import { FilterFields } from "@/components/shared/CascadeFilters";
import { byValue, cascadeFilters, type FilterLevel } from "@/lib/filters/cascade";
import { yearOptionLabel } from "@/lib/academic/format";

// Fee Permissions (HOD / College Office / Principal / VP - api/college/fees/permissions): give a student time to pay
// the fee due - the whole amount by one new date, or split into 2 or 3 payments on different dates - with a reason. In force
// at once; the status (Active / Part 1 Paid / Completed / Missed) is worked out from the student's payments.

const rupee = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const selectClass = "h-9 w-full rounded-md border bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30";
const TONE: Record<FeePermissionStatus, string> = {
  ACTIVE: "border-sky-400 text-sky-800 dark:text-sky-300",
  PART_PAID: "border-violet-400 text-violet-800 dark:text-violet-300",
  COMPLETED: "border-emerald-400 text-emerald-800 dark:text-emerald-300",
  MISSED: "border-destructive/60 text-destructive",
  CANCELLED: "text-muted-foreground",
  REPLACED: "text-muted-foreground",
};

interface PermState { status: FeePermissionStatus; paidTowards: number; owed: number; late: number; next: { no: number; amount: number; date: string } | null; until: string }
type Row = FeePermission & { reasonLabel: string; state: PermState; balance: number | null };
interface AccountHit {
  accountId: string; academicYear: string; rollNumber: string; name: string; department: string; section: string; courseName: string; year: number | null;
  studentShare: number; paid: number; balance: number; overdue: number; baseOverdue: number; suggested: number;
  instalments: { no: number; label: string; dueDate: string; amount: number; paid: number; due: number; overdue: boolean }[];
  permission: Row | null;
  /** FR: the government's part, released or not (never shown as "Paid"). */
  release: ReleaseState | null;
}

const TABS = [["active", "Active"], ["week", "Due This Week"], ["missed", "Missed"], ["all", "All"]] as const;
type PermTab = (typeof TABS)[number][0];
type Tab = PermTab | "students";
const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

async function send(url: string, method: string, body: unknown) {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Unable to save the fee permission. Try again.");
  return data;
}

export function FeePermissions({ description }: { description?: string }) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>("students");
  const [givingTo, setGivingTo] = useState<AccountHit | null>(null);
  const [filter, setFilter] = useState("");
  const [giving, setGiving] = useState(false);
  const [changing, setChanging] = useState<Row | null>(null);
  const [cancelling, setCancelling] = useState<Row | null>(null);
  const [history, setHistory] = useState<Row | null>(null);
  const q = useQuery({ queryKey: ["fee-permissions"], queryFn: () => getJson<{ today: string; rows: Row[] }>("/api/college/fees/permissions") });
  const today = q.data?.today ?? "";
  const refresh = () => { void qc.invalidateQueries({ queryKey: ["fee-permissions"] }); void qc.invalidateQueries({ queryKey: ["fee-permission-students"] }); };

  const counts = useMemo(() => {
    const rows = q.data?.rows ?? [];
    const open = (r: Row) => r.state.status === "ACTIVE" || r.state.status === "PART_PAID";
    return {
      active: rows.filter(open),
      week: rows.filter((r) => (open(r) || r.state.status === "MISSED") && r.state.next && r.state.next.date <= addDays(today, 7)),
      missed: rows.filter((r) => r.state.status === "MISSED"),
      all: rows,
    } satisfies Record<PermTab, Row[]>;
  }, [q.data, today]);

  const shown = (tab === "students" ? [] : counts[tab]).filter((r) => {
    const f = filter.trim().toUpperCase();
    return !f || r.rollNumber.toUpperCase().includes(f) || r.name.toUpperCase().includes(f) || r.department.toUpperCase().includes(f);
  });

  function exportXlsx() {
    void downloadTableXlsx({
      title: "Fee Permissions", subtitle: TABS.find((t) => t[0] === tab)?.[1],
      headers: ["Regd. No", "Name", "Department", "Section", "Academic Year", "Type", "Part 1", "Part 1 Date", "Part 2", "Part 2 Date", "Part 3", "Part 3 Date", "Paid Towards", "Still Owed", "Status", "Reason", "Given By", "Given On"],
      rows: shown.map((r) => [r.rollNumber, r.name, r.department, r.section, r.academicYear, r.kind === "SPLIT" ? "Split Payment" : "Extend Date",
        r.parts[0]?.amount ?? "", r.parts[0]?.date ?? "", r.parts[1]?.amount ?? "", r.parts[1]?.date ?? "", r.parts[2]?.amount ?? "", r.parts[2]?.date ?? "", r.state.paidTowards, r.state.owed,
        statusLabelOf(r.state), r.reasonLabel, `${r.grantedBy.name} (${r.grantedBy.role})`, r.createdAt.slice(0, 10)]),
    }, "Fee_Permissions.xlsx");
  }

  return (
    <div className="max-w-7xl space-y-5">
      <PageHeader title="Fee Permissions" description={description ?? "Extend a fee due date, or split it into 2 or 3 payments on different dates."}
        actions={<Button onClick={() => setGiving(true)}><Plus className="mr-1.5 h-4 w-4" />Give Permission</Button>} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap rounded-lg border bg-muted/40 p-0.5 text-sm" role="tablist" aria-label="Permissions">
          <button type="button" role="tab" aria-selected={tab === "students"} onClick={() => setTab("students")}
            className={cn("rounded-md px-3 py-1.5 font-medium", tab === "students" ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>Students</button>
          {TABS.map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={cn("rounded-md px-3 py-1.5 font-medium", tab === k ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>
              {l} <span className={cn("ml-1 rounded-full px-1.5 text-xs", k === "missed" && counts.missed.length ? "bg-destructive/15 text-destructive" : "bg-muted")}>{counts[k].length}</span>
            </button>
          ))}
        </div>
        {tab !== "students" && <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input className="w-56 pl-8" placeholder="Regd. No, name, department" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
          <Button variant="outline" size="sm" disabled={!shown.length} onClick={exportXlsx}><Download className="mr-1.5 h-3.5 w-3.5" />Excel</Button>
        </div>}
      </div>

      {tab === "students" ? (
        <StudentsTab onGive={setGivingTo} onChange={setChanging} onHistory={setHistory} />
      ) : (
      <Card>
        <CardContent className="p-0">
          {q.isLoading ? <p className="p-6 text-sm text-muted-foreground">Loading fee permissions...</p>
            : q.isError ? <p className="p-6 text-sm text-destructive">Unable to load fee permissions. {(q.error as Error).message}</p>
            : shown.length === 0 ? <p className="p-6 text-sm text-muted-foreground">{tab === "all" ? "No fee permissions yet. Use Give Permission to add one." : "None here."}</p>
            : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">Student</th>
                      <th className="px-3 py-2 font-medium">Pay By</th>
                      <th className="px-3 py-2 text-right font-medium">Paid / Amount</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 font-medium">Reason</th>
                      <th className="px-3 py-2 font-medium">Given By</th>
                      <th className="px-3 py-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {shown.map((r) => {
                      const open = !r.closed && r.state.status !== "COMPLETED";
                      return (
                        <tr key={r.id} className="align-top">
                          <td className="px-3 py-2.5">
                            <p className="font-medium">{r.name}</p>
                            <p className="text-xs text-muted-foreground">{r.rollNumber} · {r.department}{r.section ? ` · ${r.section}` : ""} · {r.academicYear}</p>
                          </td>
                          <td className="px-3 py-2.5">
                            <p className="mb-0.5 text-xs text-muted-foreground">{r.kind === "SPLIT" ? "Split Payment" : "Extend Date"}</p>
                            {r.parts.map((p, i) => {
                              const paid = r.state.paidTowards >= r.parts.slice(0, i + 1).reduce((n, x) => n + x.amount, 0);
                              const late = !paid && today > p.date && !r.closed;
                              return (
                                <p key={i} className={cn("whitespace-nowrap tabular-nums", paid && "text-emerald-700 dark:text-emerald-400", late && "font-medium text-destructive")}>
                                  {rupee(p.amount)} by {dmy(p.date)}{paid ? " · Paid" : late ? " · Not paid" : ""}
                                </p>
                              );
                            })}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{rupee(r.state.paidTowards)} / {rupee(r.amount)}</td>
                          <td className="px-3 py-2.5"><Badge variant="outline" className={TONE[r.state.status]}>{statusLabelOf(r.state)}</Badge></td>
                          <td className="max-w-[14rem] px-3 py-2.5">{r.reasonLabel}{r.reason !== "OTHER" && r.reasonText ? <p className="text-xs text-muted-foreground">{r.reasonText}</p> : null}</td>
                          <td className="px-3 py-2.5"><p>{r.grantedBy.name}</p><p className="text-xs text-muted-foreground">{r.grantedBy.role} · {formatDateTime(new Date(r.createdAt))}</p></td>
                          <td className="px-3 py-2.5">
                            <div className="flex justify-end gap-1">
                              {open && <Button variant="ghost" size="icon" aria-label="Change" title="Change" onClick={() => setChanging(r)}><Pencil className="h-4 w-4" /></Button>}
                              {open && <Button variant="ghost" size="icon" aria-label="Cancel Permission" title="Cancel Permission" onClick={() => setCancelling(r)}><Ban className="h-4 w-4" /></Button>}
                              <Button variant="ghost" size="icon" aria-label="History" title="History" onClick={() => setHistory(r)}><History className="h-4 w-4" /></Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
        </CardContent>
      </Card>
      )}

      {giving && <GiveDialog today={today} onClose={() => setGiving(false)} onDone={() => { setGiving(false); refresh(); }} />}
      {givingTo && <GiveDialog today={today} initial={givingTo} onClose={() => setGivingTo(null)} onDone={() => { setGivingTo(null); refresh(); }} />}
      {changing && (
        <PermissionFormDialog title="Change Fee Permission" today={today} student={changing} initial={changing} minAmount={changing.state.paidTowards}
          onClose={() => setChanging(null)}
          onSave={async (body) => { await send(`/api/college/fees/permissions/${changing.id}`, "PATCH", { ...body, action: "CHANGE", rev: changing.rev }); toast({ title: "Fee permission changed." }); setChanging(null); refresh(); }} />
      )}
      {cancelling && <CancelDialog row={cancelling} onClose={() => setCancelling(null)} onDone={() => { setCancelling(null); refresh(); }} />}
      <Dialog open={!!history} onOpenChange={(o) => !o && setHistory(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>History</DialogTitle><DialogDescription>{history?.name} · {history?.rollNumber}</DialogDescription></DialogHeader>
          <ol className="max-h-80 space-y-2 overflow-y-auto text-sm">
            {[...(history?.history ?? [])].reverse().map((h, i) => (
              <li key={i} className="rounded-md border p-2">
                <p className="font-medium">{h.action === "GIVEN" ? "Given" : h.action === "CHANGED" ? "Changed" : h.action === "CANCELLED" ? "Cancelled" : h.action === "REPLACED" ? "Replaced by a new permission" : h.action}</p>
                <p className="text-xs text-muted-foreground">{h.byName} · {formatDateTime(new Date(h.at))}</p>
                {h.detail && <p className="mt-1 text-xs">{h.detail.replace(/\d{4}-\d{2}-\d{2}/g, (d) => dmy(d))}</p>}
              </li>
            ))}
          </ol>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** A split divides the whole balance: the last part is always what is left after the others (never typed), so the fee
 *  can't be lowered through a permission. */
function withRest(list: { amount: string; date: string }[], balance: number) {
  const before = list.slice(0, -1).reduce((t, x) => t + Number(x.amount || 0), 0);
  return list.map((x, i) => (i === list.length - 1 ? { ...x, amount: String(Math.max(0, balance - before)) } : x));
}

interface FormBody { kind: FeePermissionKind; parts: { amount: number; date: string }[]; reason: FeePermissionReason; reasonText: string }

/** The form shared by Give and Change: type, amount(s) + date(s), reason. */
function PermissionForm({ today, initial, suggested, balance, paidTowards = 0, onChange }: {
  today: string; initial?: Pick<FeePermission, "kind" | "parts" | "reason" | "reasonText">;
  /** Extend Date's amount: what is due now (a change keeps the permission's own amount) - shown, never typed. */
  suggested: number;
  /** What a split must add up to: the whole balance (plus what was already paid towards this permission). */
  balance: number; paidTowards?: number; onChange: (b: FormBody) => void;
}) {
  // A change keeps the type it was given with (cancel and give a new one to switch).
  const typeLocked = !!initial;
  const [kind, setKind] = useState<FeePermissionKind>(initial?.kind ?? "EXTEND");
  // A part already paid in full stays as it was (the server refuses a change too): parts 1..n whose running total is paid.
  const lockedCount = (() => {
    let cum = 0, n = 0;
    for (const part of initial?.parts ?? []) { cum += part.amount; if (paidTowards >= cum) n++; else break; }
    return n;
  })();
  const firstAmount = String(initial?.parts[0]?.amount ?? (suggested || ""));
  const [parts, setParts] = useState<{ amount: string; date: string }[]>(() => {
    if (initial?.kind === "SPLIT") return withRest(initial.parts.map((x) => ({ amount: String(x.amount), date: x.date })), balance);
    return [{ amount: firstAmount, date: initial?.parts[0]?.date ?? "" }];
  });
  const [reason, setReason] = useState<FeePermissionReason | "">(initial?.reason ?? "");
  const [reasonText, setReasonText] = useState(initial?.reasonText ?? "");
  const emit = (next: Partial<{ kind: FeePermissionKind; parts: { amount: string; date: string }[]; reason: FeePermissionReason | ""; reasonText: string }>) => {
    const v = { kind, parts, reason, reasonText, ...next };
    const list = v.kind === "SPLIT" ? v.parts : v.parts.slice(0, 1);
    onChange({ kind: v.kind, parts: list.map((x) => ({ amount: Number(x.amount), date: x.date })), reason: v.reason as FeePermissionReason, reasonText: v.reasonText });
  };
  const update = (next: { amount: string; date: string }[], k: FeePermissionKind = kind) => {
    const list = k === "SPLIT" ? withRest(next, balance) : next;
    setParts(list); emit({ kind: k, parts: list });
  };
  /** Split into `n` parts (2 or 3): the earlier parts share the balance evenly, the last is the rest. */
  const splitInto = (n: number, current = parts) => {
    const keep = current.slice(0, Math.max(lockedCount, 0));
    const left = balance - keep.reduce((t, x) => t + Number(x.amount || 0), 0);
    const each = Math.ceil(left / (n - keep.length));
    const list = [...keep];
    for (let i = keep.length; i < n; i++) list.push({ amount: String(i < n - 1 ? each : 0), date: current[i]?.date ?? "" });
    return list;
  };
  function setKindTo(k: FeePermissionKind) {
    if (typeLocked) return;
    setKind(k);
    if (k === "EXTEND") { update([{ amount: String(suggested || ""), date: parts[0]?.date ?? "" }], k); return; }
    update(splitInto(2), k);
  }
  const setPart = (i: number, patch: Partial<{ amount: string; date: string }>) => update(parts.map((x, n) => (n === i ? { ...x, ...patch } : x)));
  const count = kind === "SPLIT" ? parts.length : 1;
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label>Permission Type</Label>
        <div className="grid grid-cols-2 gap-2">
          {([["EXTEND", "Extend Date", "Pay the amount by a new date"], ["SPLIT", "Split Payment", "Pay in 2 or 3 parts on different dates"]] as const).map(([k, l, d]) => (
            <button key={k} type="button" onClick={() => setKindTo(k)} disabled={typeLocked && kind !== k}
              className={cn("rounded-md border p-2.5 text-left text-sm disabled:cursor-not-allowed disabled:opacity-50", kind === k ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted/50")}>
              <p className="font-medium">{l}</p><p className="text-xs text-muted-foreground">{d}</p>
            </button>
          ))}
        </div>
      </div>
      {kind === "SPLIT" && (
        <div className="space-y-1.5">
          <Label>Number of Parts</Label>
          <div className="flex gap-2">
            {SPLIT_PARTS.map((n) => (
              <Button key={n} type="button" size="sm" variant={count === n ? "default" : "outline"} disabled={n <= lockedCount} onClick={() => update(splitInto(n))}>{n} Parts</Button>
            ))}
          </div>
        </div>
      )}
      <div className={cn("grid gap-3", count === 2 ? "sm:grid-cols-2" : count === 3 ? "sm:grid-cols-3" : "")}>
        {parts.slice(0, count).map((part, i) => {
          const locked = i < lockedCount;
          const last = kind === "SPLIT" && i === count - 1;
          const prevDate = parts[i - 1]?.date;
          return (
            <div key={i} className="space-y-2 rounded-md border p-3">
              {kind === "SPLIT" && <p className="text-xs font-medium text-muted-foreground">Part {i + 1}{locked && <span className="ml-1 text-emerald-700 dark:text-emerald-300">· Paid - can&apos;t change</span>}</p>}
              <div className="space-y-1"><Label htmlFor={`fp-a${i + 1}`}>Amount (₹)</Label>{kind === "EXTEND"
                ? <><Input id="fp-a1" value={part.amount ? rupee(Number(part.amount)) : "-"} readOnly className="bg-muted/50" /><p className="text-xs text-muted-foreground">{Number(part.amount) > 0 ? "The amount due - can't be changed" : "Nothing is due now. Use Split Payment instead."}</p></>
                : last
                  ? <><Input id={`fp-a${i + 1}`} inputMode="numeric" value={part.amount} readOnly className="bg-muted/50" /><p className="text-xs text-muted-foreground">The rest of the balance</p></>
                  : <Input id={`fp-a${i + 1}`} inputMode="numeric" value={part.amount} disabled={locked} onChange={(e) => setPart(i, { amount: e.target.value.replace(/\D/g, "") })} />}</div>
              <div className="space-y-1"><Label htmlFor={`fp-d${i + 1}`}>Pay By</Label><Input id={`fp-d${i + 1}`} type="date" min={locked ? undefined : prevDate && prevDate > today ? prevDate : today} value={part.date} disabled={locked} onChange={(e) => setPart(i, { date: e.target.value })} /></div>
            </div>
          );
        })}
      </div>
      {kind === "SPLIT" && <p className="text-sm">Total: <span className="font-medium tabular-nums">{rupee(balance)}</span> <span className="text-muted-foreground">(the whole balance)</span></p>}
      <div className="space-y-1.5">
        <Label htmlFor="fp-reason">Reason</Label>
        <select id="fp-reason" className={selectClass} value={reason} onChange={(e) => { const v = e.target.value as FeePermissionReason; setReason(v); emit({ reason: v }); }}>
          <option value="">Select a reason</option>
          {PERMISSION_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="fp-text">{reason === "OTHER" ? "Reason Details" : "Note (Optional)"}</Label>
        <Textarea id="fp-text" rows={2} maxLength={300} value={reasonText} placeholder={reason === "OTHER" ? "Write the reason" : "Anything to note, e.g. UPI limit Rs. 1,00,000 a day"}
          onChange={(e) => { setReasonText(e.target.value); emit({ reasonText: e.target.value }); }} />
      </div>
    </div>
  );
}

function PermissionFormDialog({ title, today, student, initial, suggested = 0, minAmount = 0, onClose, onSave }: {
  title: string; today: string; student: Pick<AccountHit, "name" | "rollNumber" | "academicYear">; initial?: Row; suggested?: number; minAmount?: number;
  onClose: () => void; onSave: (b: FormBody) => Promise<void>;
}) {
  const splitTotal = (initial?.balance ?? initial?.amount ?? 0) + minAmount;
  const [body, setBody] = useState<FormBody | null>(initial ? {
    kind: initial.kind, reason: initial.reason, reasonText: initial.reasonText ?? "",
    parts: initial.kind === "SPLIT" && initial.parts.length >= 2
      ? withRest(initial.parts.map((x) => ({ amount: String(x.amount), date: x.date })), splitTotal).map((x) => ({ amount: Number(x.amount), date: x.date }))
      : initial.parts,
  } : null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{student.name} · {student.rollNumber} · {student.academicYear}</DialogDescription></DialogHeader>
        {minAmount > 0 && <p className="rounded-md bg-muted px-3 py-2 text-sm">{rupee(minAmount)} is already paid towards this permission.</p>}
        <PermissionForm today={today} initial={initial} suggested={initial?.kind === "EXTEND" ? initial.amount : suggested} balance={splitTotal} paidTowards={minAmount} onChange={setBody} />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
          <Button disabled={busy || !body} onClick={async () => {
            if (!body) return;
            setBusy(true);
            try { await onSave(body); } catch (e) { toast({ title: "Unable to save the fee permission.", description: (e as Error).message, variant: "destructive" }); } finally { setBusy(false); }
          }}>{busy ? "Saving..." : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function GiveDialog({ today, initial, onClose, onDone }: { today: string; initial?: AccountHit; onClose: () => void; onDone: () => void }) {
  const [q, setQ] = useState("");
  const [asked, setAsked] = useState("");
  const [picked, setPicked] = useState<AccountHit | null>(initial ?? null);
  const [body, setBody] = useState<FormBody | null>(null);
  const [busy, setBusy] = useState(false);
  const search = useQuery({
    queryKey: ["fee-permission-student", asked], enabled: asked.length >= 3,
    queryFn: () => getJson<{ rows: AccountHit[] }>(`/api/college/fees/permissions/student?q=${encodeURIComponent(asked)}`),
  });
  const running = picked?.permission && (picked.permission.state.status === "ACTIVE" || picked.permission.state.status === "PART_PAID");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>Give Fee Permission</DialogTitle><DialogDescription>Find the student by Regd. No or Student Mobile No.</DialogDescription></DialogHeader>
        {!picked ? (
          <div className="space-y-3">
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setAsked(q.trim()); }}>
              <Input autoFocus placeholder="Regd. No or Student Mobile No" value={q} onChange={(e) => setQ(e.target.value)} />
              <Button type="submit" disabled={q.trim().length < 3}><Search className="mr-1.5 h-4 w-4" />Find</Button>
            </form>
            {search.isFetching && <p className="text-sm text-muted-foreground">Searching...</p>}
            {search.isError && <p className="text-sm text-destructive">{(search.error as Error).message}</p>}
            {search.data && search.data.rows.length === 0 && <p className="text-sm text-muted-foreground">No fee account found for that student in your departments.</p>}
            <div className="divide-y rounded-md border">
              {search.data?.rows.map((r) => (
                <button key={r.accountId} type="button" onClick={() => setPicked(r)} className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-sm hover:bg-muted/50">
                  <span><span className="font-medium">{r.name}</span> <span className="text-muted-foreground">· {r.rollNumber} · {r.department}{r.section ? ` · ${r.section}` : ""}</span>
                    <span className="block text-xs text-muted-foreground">{r.courseName} · {r.academicYear}</span></span>
                  <span className="text-right text-xs tabular-nums"><span className="block">Balance {rupee(Math.max(0, r.balance))}</span>
                    {r.baseOverdue > 0 && <span className="block text-destructive">Overdue {rupee(r.baseOverdue)}</span>}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-md border p-3 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div><p className="font-medium">{picked.name}</p><p className="text-xs text-muted-foreground">{picked.rollNumber} · {picked.department}{picked.section ? ` · ${picked.section}` : ""} · {picked.academicYear}</p></div>
                <Button variant="ghost" size="sm" onClick={() => { setPicked(null); setBody(null); }}>Change Student</Button>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                <div className="rounded bg-muted/50 p-1.5"><p className="text-xs text-muted-foreground">To Pay</p><p className="font-medium tabular-nums">{rupee(picked.studentShare)}</p></div>
                <div className="rounded bg-muted/50 p-1.5"><p className="text-xs text-muted-foreground">Paid</p><p className="font-medium tabular-nums">{rupee(picked.paid)}</p></div>
                <div className="rounded bg-muted/50 p-1.5"><p className="text-xs text-muted-foreground">Balance</p><p className="font-medium tabular-nums">{rupee(Math.max(0, picked.balance))}</p></div>
              </div>
              <table className="mt-2 w-full text-xs">
                <tbody>
                  {picked.instalments.map((x) => (
                    <tr key={x.no} className="border-t">
                      <td className="py-1">{x.label}</td><td className="py-1">Due {dmy(x.dueDate) || "-"}</td>
                      <td className="py-1 text-right tabular-nums">{rupee(x.amount)}</td>
                      <td className={cn("py-1 text-right tabular-nums", x.overdue && "font-medium text-destructive")}>{x.due > 0 ? `${rupee(x.due)} ${x.overdue ? "overdue" : "due"}` : x.amount > 0 ? "Paid" : "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {running ? (
              <p className="rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                This student already has a fee permission running ({picked.permission!.parts.map((p) => `${rupee(p.amount)} by ${dmy(p.date)}`).join(", ")}). Change it or cancel it from the list.
              </p>
            ) : picked.balance <= 0 ? (
              <p className="rounded-md bg-muted px-3 py-2 text-sm">Nothing is due on this fee.</p>
            ) : (
              <>
                {picked.permission?.state.status === "MISSED" && <p className="text-sm text-destructive">The earlier permission was missed. Saving gives a new one in its place.</p>}
                <PermissionForm today={today} suggested={picked.suggested} balance={picked.balance} onChange={setBody} />
              </>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
          {picked && !running && picked.balance > 0 && (
            <Button disabled={busy || !body} onClick={async () => {
              if (!body) return;
              setBusy(true);
              try { await send("/api/college/fees/permissions", "POST", { ...body, accountId: picked.accountId }); toast({ title: "Fee permission given." }); onDone(); }
              catch (e) { toast({ title: "Unable to give the fee permission.", description: (e as Error).message, variant: "destructive" }); }
              finally { setBusy(false); }
            }}>{busy ? "Saving..." : "Give Permission"}</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({ row, onClose, onDone }: { row: Row; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Cancel Fee Permission</DialogTitle><DialogDescription>{row.name} · {row.rollNumber}. The amount becomes overdue again from its original due date.</DialogDescription></DialogHeader>
        <div className="space-y-1.5"><Label htmlFor="fp-cancel">Reason</Label><Textarea id="fp-cancel" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
          <Button variant="destructive" disabled={busy || !reason.trim()} onClick={async () => {
            setBusy(true);
            try { await send(`/api/college/fees/permissions/${row.id}`, "PATCH", { action: "CANCEL", rev: row.rev, reason }); toast({ title: "Fee permission cancelled." }); onDone(); }
            catch (e) { toast({ title: "Unable to cancel the fee permission.", description: (e as Error).message, variant: "destructive" }); }
            finally { setBusy(false); }
          }}>{busy ? "Cancelling..." : "Cancel Permission"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const SHOW_STEP = 200;
const classOf = (r: AccountHit) => [r.department, r.year ? `Year ${r.year}` : "", r.section ? `Section ${r.section}` : ""].filter(Boolean).join(" · ");
// Optional Department -> Year -> Section filters over the loaded students.
const STUDENT_LEVELS: FilterLevel<AccountHit>[] = [
  { key: "department", label: "Department", all: "All Departments", value: (r) => r.department, text: (r) => r.department || "Not Set" },
  { key: "year", label: "Year", all: "All Years", order: byValue, value: (r) => String(r.year ?? ""), text: (r) => (r.year ? yearOptionLabel(r.year) : "Year Not Set") },
  { key: "section", label: "Section", all: "All Sections", value: (r) => r.section, text: (r) => r.section || "Not Set" },
];
const isRunning = (p: Row | null) => !!p && !p.closed && (p.state.status === "ACTIVE" || p.state.status === "PART_PAID");

/** Every student of the caller's scope with a fee account in the academic year: balance, overdue and permission, with
 *  Give Permission on each row (api/college/fees/permissions/students). */
function StudentsTab({ onGive, onChange, onHistory }: { onGive: (a: AccountHit) => void; onChange: (r: Row) => void; onHistory: (r: Row) => void }) {
  const [year, setYear] = useState("");
  const [picks, setPicks] = useState<Record<string, string | undefined>>({});
  const [show, setShow] = useState<"all" | "dues" | "overdue" | "permission">("all");
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(SHOW_STEP);
  // The first view (current year) loads on open; picking another year waits for Load.
  const liveYear = useMemo(() => ({ year }), [year]);
  const { applied, dirty, load } = useAppliedFilters(liveYear);
  const q = useQuery({
    queryKey: ["fee-permission-students", applied.year],
    queryFn: () => getJson<{ today: string; academicYear: string; years: string[]; rows: AccountHit[] }>(`/api/college/fees/permissions/students${applied.year ? `?academicYear=${encodeURIComponent(applied.year)}` : ""}`),
  });
  const rows = useMemo(() => q.data?.rows ?? [], [q.data]);
  const cls = cascadeFilters(rows, STUDENT_LEVELS, picks);
  const clsText = STUDENT_LEVELS.map((l) => cls.options[l.key].find((o) => o.value === cls.selected[l.key])?.label).filter(Boolean).join(" · ");
  const shown = cls.matches.filter((r) => {
    if (show === "dues" && r.balance <= 0) return false;
    if (show === "overdue" && r.baseOverdue <= 0) return false;
    if (show === "permission" && !r.permission) return false;
    const f = filter.trim().toUpperCase();
    return !f || r.rollNumber.toUpperCase().includes(f) || r.name.toUpperCase().includes(f);
  });
  const totals = shown.reduce((t, r) => ({ balance: t.balance + Math.max(0, r.balance), overdue: t.overdue + r.overdue }), { balance: 0, overdue: 0 });

  function exportXlsx() {
    void downloadTableXlsx({
      title: "Fee Permissions - Students", subtitle: [q.data?.academicYear, clsText].filter(Boolean).join(" · "),
      headers: ["Regd. No", "Name", "Department", "Year", "Section", "To Pay", "Paid", "Balance", "FR (Government)", "Overdue", "Permission", "Pay By"],
      rows: shown.map((r) => [r.rollNumber, r.name, r.department, r.year ?? "", r.section, r.studentShare, r.paid, Math.max(0, r.balance), r.release ? RELEASE_LABEL[r.release.status] : "", r.overdue,
        r.permission ? statusLabelOf(r.permission.state) : "", r.permission ? r.permission.parts.map((p) => `${p.amount} by ${dmy(p.date)}`).join(", ") : ""]),
    }, "Fee_Permissions_Students.xlsx");
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-32">
          <Label htmlFor="fp-year" className="mb-1 block text-xs text-muted-foreground">Academic Year</Label>
          <select id="fp-year" className={selectClass} value={year || q.data?.academicYear || ""} onChange={(e) => { setYear(e.target.value); }}>
            {(q.data?.years ?? []).map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
        <LoadButton dirty={dirty} loading={q.isFetching} onClick={() => { load(); setPicks({}); setLimit(SHOW_STEP); }} />
        <FilterFields levels={STUDENT_LEVELS} options={cls.options} selected={cls.selected} idPrefix="fp" className="grid min-w-[18rem] flex-1 gap-3 sm:grid-cols-3"
          onPick={(key, v) => { setPicks({ ...cls.selected, [key]: v }); setLimit(SHOW_STEP); }} />
        <div className="w-48">
          <Label htmlFor="fp-show" className="mb-1 block text-xs text-muted-foreground">Show</Label>
          <select id="fp-show" className={selectClass} value={show} onChange={(e) => { setShow(e.target.value as typeof show); setLimit(SHOW_STEP); }}>
            <option value="all">All Students</option>
            <option value="dues">Balance to Pay</option>
            <option value="overdue">Overdue</option>
            <option value="permission">With a Permission</option>
          </select>
        </div>
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="w-56 pl-8" placeholder="Regd. No or name" value={filter} onChange={(e) => { setFilter(e.target.value); setLimit(SHOW_STEP); }} />
        </div>
        <Button variant="outline" size="sm" className="h-9" disabled={!shown.length} onClick={exportXlsx}><Download className="mr-1.5 h-3.5 w-3.5" />Excel</Button>
      </div>

      <Card>
        <CardContent className="p-0">
          {q.isLoading ? <p className="p-6 text-sm text-muted-foreground">Loading students...</p>
            : q.isError ? <p className="p-6 text-sm text-destructive">Unable to load students. {(q.error as Error).message}</p>
            : !rows.length ? <p className="p-6 text-sm text-muted-foreground">No fee has been raised for your students{q.data?.academicYear ? ` in ${q.data.academicYear}` : ""} yet.</p>
            : (
              <>
                <div className="flex flex-wrap gap-x-6 gap-y-1 border-b px-4 py-2.5 text-sm">
                  <span><span className="text-muted-foreground">Students</span> <span className="font-medium tabular-nums">{shown.length}</span></span>
                  <span><span className="text-muted-foreground">Balance</span> <span className="font-medium tabular-nums">{rupee(totals.balance)}</span></span>
                  <span><span className="text-muted-foreground">Overdue</span> <span className={cn("font-medium tabular-nums", totals.overdue > 0 && "text-destructive")}>{rupee(totals.overdue)}</span></span>
                </div>
                {shown.length === 0 ? <p className="p-6 text-sm text-muted-foreground">No students match.</p> : (
                  <div className="max-h-[65vh] overflow-auto">
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 z-10 border-b bg-muted text-left text-xs text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2 font-medium">Student</th>
                          <th className="px-3 py-2 font-medium">Class</th>
                          <th className="px-3 py-2 text-right font-medium">To Pay</th>
                          <th className="px-3 py-2 text-right font-medium">Paid</th>
                          <th className="px-3 py-2 text-right font-medium">Balance</th>
                          <th className="px-3 py-2 text-right font-medium">Overdue</th>
                          <th className="px-3 py-2 font-medium">Permission</th>
                          <th className="px-3 py-2" />
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {shown.slice(0, limit).map((r) => {
                          const p = r.permission;
                          const running = isRunning(p);
                          return (
                            <tr key={r.accountId} className="align-top hover:bg-muted/30">
                              <td className="px-3 py-2"><p className="font-medium">{r.name}</p><p className="text-xs text-muted-foreground tabular-nums">{r.rollNumber}</p></td>
                              <td className="px-3 py-2 text-xs">{classOf(r)}</td>
                              <td className="px-3 py-2 text-right tabular-nums">{rupee(r.studentShare)}</td>
                              <td className="px-3 py-2 text-right tabular-nums">{rupee(r.paid)}</td>
                              <td className="px-3 py-2 text-right tabular-nums">{r.balance > 0 ? rupee(r.balance) : r.release && r.studentShare <= 0
                                ? <span className="inline-flex items-center gap-1 whitespace-nowrap"><span className="text-xs font-semibold text-muted-foreground">FR</span><ReleaseBadge status={r.release.status} /></span>
                                : <span className="text-emerald-700 dark:text-emerald-400">Paid</span>}
                                {r.release && r.studentShare > 0 && <span className="mt-0.5 flex justify-end"><ReleaseBadge status={r.release.status} /></span>}</td>
                              <td className={cn("px-3 py-2 text-right tabular-nums", r.baseOverdue > 0 && "text-destructive")}>
                                {r.baseOverdue > 0 ? rupee(r.baseOverdue) : "-"}
                                {r.baseOverdue > r.overdue && <span className="block text-xs text-muted-foreground">{rupee(r.baseOverdue - r.overdue)} on permission</span>}
                              </td>
                              <td className="px-3 py-2">
                                {p ? (
                                  <>
                                    <Badge variant="outline" className={TONE[p.state.status]}>{statusLabelOf(p.state)}</Badge>
                                    <p className="mt-0.5 whitespace-nowrap text-xs text-muted-foreground">{p.parts.map((x) => `${rupee(x.amount)} by ${dmy(x.date)}`).join(", ")}</p>
                                  </>
                                ) : <span className="text-xs text-muted-foreground">None</span>}
                              </td>
                              <td className="px-3 py-2">
                                <div className="flex justify-end gap-1">
                                  {running ? (
                                    <Button variant="outline" size="sm" onClick={() => onChange(p!)}><Pencil className="mr-1 h-3.5 w-3.5" />Change</Button>
                                  ) : r.balance > 0 ? (
                                    <Button size="sm" onClick={() => onGive(r)}><Plus className="mr-1 h-3.5 w-3.5" />Give Permission</Button>
                                  ) : null}
                                  {p && <Button variant="ghost" size="icon" aria-label="History" title="History" onClick={() => onHistory(p)}><History className="h-4 w-4" /></Button>}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {shown.length > limit && (
                      <div className="border-t p-3 text-center">
                        <Button variant="outline" size="sm" onClick={() => setLimit((n) => n + SHOW_STEP)}>Show More ({shown.length - limit} more)</Button>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
        </CardContent>
      </Card>
    </div>
  );
}
