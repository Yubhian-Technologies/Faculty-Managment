"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { EmptyState } from "@/components/shared/EmptyState";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { UnitAttendance } from "@/components/officeUnits/UnitAttendance";
import { UnitSettings } from "@/components/officeUnits/UnitSettings";
import { UnitFaculty } from "@/components/officeUnits/UnitFaculty";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { formatDate } from "@/lib/utils";

interface Leave { id: string; employeeName: string; unit: string; leaveTypeCode: string | null; isOtherRequest: boolean; forwardToTitle?: string; fromDate: string | null; toDate: string | null; totalDays: number; reason: string }
interface Permission { id: string; employeeName: string; unit: string; date: string; fromTime: string; toTime: string; reason: string }
type Kind = "LEAVE" | "PERMISSION";

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(url);
  return res.json() as Promise<T>;
}

type Tab = "requests" | "faculty" | "attendance" | "settings";

// An office unit's leave and permission requests (its head or the College Office), and for a head the staff's
// attendance and the unit's settings. ?tab= opens one (a missed check-in notification links to attendance).
export default function UnitApprovalsPage() {
  return (
    <Suspense>
      <UnitApprovals />
    </Suspense>
  );
}

function UnitApprovals() {
  const params = useSearchParams();
  const [picked, setPicked] = useState<Tab | null>(null);
  const inbox = useQuery({ queryKey: ["office-unit-approvals"], queryFn: () => getJson<{ leaves: Leave[]; permissions: Permission[] }>("/api/college/office-units/approvals") });
  const me = useQuery({ queryKey: ["office-unit-me"], queryFn: () => getJson<{ heads: string[] }>("/api/college/office-units/me") });
  const [rejecting, setRejecting] = useState<{ kind: Kind; id: string } | null>(null);
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  async function decide(kind: Kind, id: string, action: "APPROVE" | "REJECT", extra: { remarks?: string; isPaidLeave?: boolean } = {}) {
    setBusy(id);
    try {
      const res = await fetch("/api/college/office-units/approvals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, id, action, ...extra }) });
      const j = (await res.json().catch(() => ({}))) as { error?: string; forwarded?: boolean };
      if (!res.ok) toast({ variant: "destructive", title: j.error ?? "Unable to save the decision." });
      else {
        toast({ variant: "success", title: j.forwarded ? "Request forwarded." : action === "APPROVE" ? "Request approved." : "Request rejected." });
        setRejecting(null);
        setRemarks("");
      }
      await inbox.refetch();
    } catch {
      toast({ variant: "destructive", title: "Unable to save the decision." });
    } finally { setBusy(null); }
  }

  const heads = me.data?.heads ?? [];
  const asked = picked ?? (params.get("tab") as Tab | null);
  const tab: Tab = heads.length > 0 && (asked === "attendance" || asked === "settings" || asked === "faculty") ? asked : "requests";
  const leaves = inbox.data?.leaves ?? [];
  const permissions = inbox.data?.permissions ?? [];
  const actions = (kind: Kind, id: string, other = false, forwardTo?: string) => (
    <div className="flex flex-wrap gap-2">
      {other ? (
        <>
          <Button size="sm" disabled={busy === id} onClick={() => void decide(kind, id, "APPROVE", { isPaidLeave: true })}>Forward as Paid</Button>
          <Button size="sm" variant="outline" disabled={busy === id} onClick={() => void decide(kind, id, "APPROVE", { isPaidLeave: false })}>Forward as Unpaid</Button>
        </>
      ) : (
        <Button size="sm" disabled={busy === id} onClick={() => void decide(kind, id, "APPROVE")}>{forwardTo ? `Forward to ${forwardTo}` : "Approve"}</Button>
      )}
      <Button size="sm" variant="outline" disabled={busy === id} onClick={() => setRejecting({ kind, id })}>Reject</Button>
    </div>
  );
  const row = "flex flex-col gap-3 rounded-lg border bg-card p-4 sm:flex-row sm:items-center sm:justify-between";

  return (
    <div className="space-y-6">
      <PageHeader title="My Unit" description="Your unit's requests, faculty, attendance and settings." backHref="/" />

      {heads.length > 0 && (
        <SegmentedTabs value={tab} onChange={(k) => setPicked(k as Tab)} options={[{ key: "requests", label: "Requests" }, { key: "faculty", label: "Faculty" }, { key: "attendance", label: "Attendance" }, { key: "settings", label: "Settings" }]} />
      )}

      {tab === "attendance" && <UnitAttendance initialView={params.get("view")} />}
      {tab === "settings" && heads.map((unit) => <UnitSettings key={unit} unit={unit} />)}
      {tab === "faculty" && heads.map((unit) => <UnitFaculty key={unit} office={unit} />)}

      {tab === "requests" && <>

      {inbox.isLoading && <div className="h-24 animate-pulse rounded-lg border bg-muted/40" />}
      {inbox.isError && <EmptyState title="Unable to load the requests." action={<Button variant="outline" onClick={() => void inbox.refetch()}>Try Again</Button>} />}
      {inbox.data && leaves.length + permissions.length === 0 && <EmptyState title="No Requests Waiting" />}

      {leaves.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-base font-semibold text-foreground">Leave Requests</h2>
          {leaves.map((r) => (
            <div key={r.id} className={row}>
              <div className="min-w-0 space-y-1">
                <p className="font-medium text-foreground">{r.employeeName} <span className="font-normal text-muted-foreground">· {r.unit}</span></p>
                <p className="text-sm text-muted-foreground">
                  {r.leaveTypeCode ?? "Other"} · {r.fromDate ? formatDate(new Date(r.fromDate)) : "-"} to {r.toDate ? formatDate(new Date(r.toDate)) : "-"} · {r.totalDays} day{r.totalDays === 1 ? "" : "s"}
                </p>
                {r.reason && <p className="text-sm text-muted-foreground">{r.reason}</p>}
              </div>
              {actions("LEAVE", r.id, r.isOtherRequest, r.forwardToTitle)}
            </div>
          ))}
        </section>
      )}

      {permissions.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-base font-semibold text-foreground">Permission Requests</h2>
          {permissions.map((r) => (
            <div key={r.id} className={row}>
              <div className="min-w-0 space-y-1">
                <p className="font-medium text-foreground">{r.employeeName} <span className="font-normal text-muted-foreground">· {r.unit}</span></p>
                <p className="text-sm text-muted-foreground">{formatDate(new Date(`${r.date}T00:00:00+05:30`))} · {r.fromTime} to {r.toTime}</p>
                <p className="text-sm text-muted-foreground">{r.reason}</p>
              </div>
              {actions("PERMISSION", r.id)}
            </div>
          ))}
        </section>
      )}

      </>}

      <ConfirmDialog
        open={!!rejecting} onOpenChange={(o) => { if (!o) { setRejecting(null); setRemarks(""); } }}
        title="Reject Request" confirmLabel="Reject" variant="destructive"
        loading={!!busy} confirmDisabled={!remarks.trim()}
        onConfirm={() => { if (rejecting) void decide(rejecting.kind, rejecting.id, "REJECT", { remarks: remarks.trim() }); }}
      >
        <div className="space-y-2">
          <Label htmlFor="reject-reason">Reason</Label>
          <Textarea id="reject-reason" value={remarks} maxLength={500} onChange={(e) => setRemarks(e.target.value)} />
        </div>
      </ConfirmDialog>
    </div>
  );
}
