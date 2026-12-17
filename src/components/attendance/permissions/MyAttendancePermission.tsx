"use client";

import { useCallback, useEffect, useState } from "react";
import { Clock3, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { toast } from "@/hooks/useToast";
import { dmy } from "@/lib/utils";
import { permissionPhase, weekdaysLabel, type AttendancePermission } from "@/lib/attendance/attendancePermission";
import { PermissionDialog, type PermissionSettings } from "./PermissionDialog";

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  PENDING: { label: "Pending", cls: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  ACTIVE: { label: "Accepted", cls: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" },
  UPCOMING: { label: "Accepted · Upcoming", cls: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300" },
  REJECTED: { label: "Rejected", cls: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300" },
  ENDED: { label: "Ended", cls: "bg-muted text-muted-foreground" },
  REVOKED: { label: "Withdrawn", cls: "bg-muted text-muted-foreground" },
  CANCELLED: { label: "Cancelled", cls: "bg-muted text-muted-foreground" },
};

export interface MyAttendancePermissionsState {
  visible: AttendancePermission[];
  canRequest: boolean;
  settings: PermissionSettings | null;
  loaded: boolean;
  requestOpen: boolean;
  setRequestOpen: (o: boolean) => void;
  cancellingId: string | null;
  cancelRequest: (p: AttendancePermission) => Promise<void>;
  reload: () => void;
}

export function useMyAttendancePermissions(): MyAttendancePermissionsState {
  const [requests, setRequests] = useState<AttendancePermission[]>([]);
  const [canRequest, setCanRequest] = useState(false);
  const [settings, setSettings] = useState<PermissionSettings | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [requestOpen, setRequestOpen] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/college/attendance/permissions?mine=1", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null) as Promise<{
        requests?: AttendancePermission[];
        permissions?: AttendancePermission[];
        canRequest?: boolean;
        settings?: PermissionSettings;
      } | null>)
      .then((d) => {
        if (cancelled || !d) return;
        setRequests(d.requests ?? d.permissions ?? []);
        setCanRequest(!!d.canRequest);
        if (d.settings) setSettings(d.settings);
        setLoaded(true);
      })
      .catch(() => { if (!cancelled) setLoaded(true); });
    return () => { cancelled = true; };
  }, [reloadKey]);

  const cancelRequest = useCallback(async (p: AttendancePermission) => {
    setCancellingId(p.id);
    try {
      const res = await fetch(`/api/college/attendance/permissions/${p.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "CANCEL", expectedUpdatedAt: p.updatedAt }),
      });
      const d = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Unable to cancel the request.");
      toast({ title: "Permission request cancelled." });
      reload();
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setCancellingId(null);
    }
  }, [reload]);

  const today = settings?.today ?? "";
  const visible = requests.filter((p) => {
    const phase = permissionPhase(p, today);
    return phase === "PENDING" || phase === "ACTIVE" || phase === "UPCOMING" || phase === "REJECTED";
  });

  return { visible, canRequest, settings, loaded, requestOpen, setRequestOpen, cancellingId, cancelRequest, reload };
}

export function RequestPermissionButton({ state }: { state: MyAttendancePermissionsState }) {
  if (!state.loaded || !state.canRequest) return null;
  return (
    <>
      <Button variant="outline" onClick={() => state.setRequestOpen(true)} disabled={!state.settings}>
        <Plus className="h-4 w-4 mr-1.5" />
        Request Permission
      </Button>
      <PermissionDialog
        open={state.requestOpen}
        onOpenChange={state.setRequestOpen}
        mode="REQUEST"
        settings={state.settings}
        onSaved={state.reload}
      />
    </>
  );
}

export function MyAttendancePermissionList({ state }: { state: MyAttendancePermissionsState }) {
  if (!state.loaded || state.visible.length === 0) return null;
  const today = state.settings?.today ?? "";

  return (
    <Card>
      <CardContent className="space-y-3 p-4 text-sm">
        <p className="flex items-center gap-1.5 font-medium">
          <Clock3 className="h-4 w-4" />
          Attendance Permissions
        </p>
        <div className="divide-y rounded-md border">
          {state.visible.map((p) => {
            const phase = permissionPhase(p, today);
            const badge = STATUS_BADGE[phase] ?? STATUS_BADGE.ACTIVE;
            const timings = [p.checkInBy ? `Check in by ${p.checkInBy}` : "", p.checkOutFrom ? `Check out from ${p.checkOutFrom}` : ""].filter(Boolean).join(" · ");
            const wasModified = !!p.requestedRange && (
              p.requestedRange.from !== p.from ||
              p.requestedRange.to !== p.to ||
              p.requestedRange.weekdays.join() !== p.weekdays.join() ||
              p.requestedRange.checkInBy !== p.checkInBy ||
              p.requestedRange.checkOutFrom !== p.checkOutFrom
            );
            return (
              <div key={p.id} className="flex flex-wrap items-start justify-between gap-2 p-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${badge.cls}`}>{badge.label}</span>
                    <span className="font-medium">{timings}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {dmy(p.from)} to {dmy(p.to)} · {weekdaysLabel(p.weekdays)}
                    {p.grantedByName ? ` · Accepted by ${p.grantedByName}` : ""}
                  </p>
                  {wasModified && p.requestedRange && (
                    <p className="text-xs text-sky-700 dark:text-sky-300">
                      Modified from your request ({dmy(p.requestedRange.from)} to {dmy(p.requestedRange.to)}, {weekdaysLabel(p.requestedRange.weekdays)})
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground">Reason: {p.reason}</p>
                  {p.decisionNote && (
                    <p className={`text-xs ${phase === "REJECTED" ? "text-red-700 dark:text-red-300" : "text-muted-foreground"}`}>
                      {phase === "REJECTED" ? "Rejection reason: " : "Approver note: "}{p.decisionNote}
                    </p>
                  )}
                  {phase === "ACTIVE" && p.checkInBy && (
                    <p className="text-xs text-muted-foreground">Checking in after {p.checkInBy} is still Late.</p>
                  )}
                  {phase === "ACTIVE" && p.checkOutFrom && (
                    <p className="text-xs text-muted-foreground">Classes after {p.checkOutFrom} must still be adjusted.</p>
                  )}
                </div>
                {phase === "PENDING" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void state.cancelRequest(p)}
                    loading={state.cancellingId === p.id}
                  >
                    <X className="h-3.5 w-3.5 mr-1" />
                    Cancel
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

// Standalone wrapper (renders list + button together if used outside the top-bar split).
export function MyAttendancePermission() {
  const state = useMyAttendancePermissions();
  if (!state.loaded) return null;
  if (!state.canRequest && state.visible.length === 0) return null;
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <RequestPermissionButton state={state} />
      </div>
      <MyAttendancePermissionList state={state} />
    </div>
  );
}
