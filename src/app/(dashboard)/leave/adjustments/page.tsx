"use client";

import { useEffect, useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/hooks/useToast";
import { formatDate } from "@/lib/utils";
import type { Timestamp } from "firebase/firestore";
import type { AdjustmentKind } from "@/types/leave";
import { useAuthStore } from "@/store/authStore";
import { ClassAdjustmentsPanel } from "@/components/classAdjustments/ClassAdjustmentsPanel";

interface PeriodItem {
  date: string;
  timetableSlotId: string;
  day: string;
  periodNumber: number;
  subjectName: string;
  sectionName: string | null;
  startTime?: string;
  endTime?: string;
}
interface AdjustmentItem {
  requestId: string;
  /** College Admin: the named person this pending request belongs to (answered on their behalf). */
  onBehalfOf?: { uid: string; name: string };
  kind: AdjustmentKind;
  employeeName: string;
  department: string | null;
  fromDate: Timestamp;
  toDate: Timestamp;
  totalDays: number;
  reason: string;
  periods?: PeriodItem[];
  handoverNote?: string | null;
}

// Accept/decline inbox for substitute and handover requests named on someone
// else's leave request - see types/leave.ts's AdjustmentRequest and
// PENDING_ACCEPTANCE. Reached from the "Adjustment Request" notification
// (any leave-applicant role can land here - see LEAVE_ADJUSTMENTS_PATH in
// proxy.ts). A substitute covering several periods can decline just some of
// them (check the ones they can't cover) and accept the rest in one submit -
// no need to reject the whole bundle over a single clash.
// One card per request + person (a College Admin sees several people's pending requests on one leave).
const ik = (item: { requestId: string; onBehalfOf?: { uid: string } }) => `${item.requestId}|${item.onBehalfOf?.uid ?? ""}`;

export default function LeaveAdjustmentsPage() {
  // Faculty (and HODs) also adjust / swap a class with a colleague here - no leave involved.
  const role = useAuthStore((s) => s.user?.role);
  const teaches = role === "PANEL_MEMBER" || role === "HOD";
  const [items, setItems] = useState<AdjustmentItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [declinedKeys, setDeclinedKeys] = useState<Record<string, Set<string>>>({});
  const [reasonByRequest, setReasonByRequest] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  // Two lists, one tab each, so a long class adjustment history never pushes the cover requests out of sight.
  // "?adjust=<slotId>" (early check-out) opens on the class tab.
  const [tab, setTab] = useState<"cover" | "class">(() => (typeof window !== "undefined" && new URLSearchParams(window.location.search).has("adjust") ? "class" : "cover"));
  const [classAsked, setClassAsked] = useState(0);

  function load() {
    setIsLoading(true);
    fetch("/api/leave/adjustment-requests")
      .then((r) => r.json() as Promise<{ items?: AdjustmentItem[] }>)
      .then((d) => setItems(d.items ?? []))
      .catch(() => toast({ variant: "destructive", title: "Unable to load adjustment requests" }))
      .finally(() => setIsLoading(false));
  }

  useEffect(load, []);

  function toggleDeclined(requestId: string, key: string) {
    setDeclinedKeys((prev) => {
      const set = new Set(prev[requestId] ?? []);
      if (set.has(key)) set.delete(key); else set.add(key);
      return { ...prev, [requestId]: set };
    });
  }

  async function submitSubstitute(item: AdjustmentItem) {
    const declined = declinedKeys[ik(item)] ?? new Set<string>();
    setBusyId(ik(item));
    try {
      const res = await fetch(`/api/leave/applications/${item.requestId}/adjustment-response`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          response: "PARTIAL",
          declinedPeriods: Array.from(declined).map((key) => {
            const [date, timetableSlotId] = key.split("|");
            return { date, timetableSlotId };
          }),
          declineReason: reasonByRequest[ik(item)],
          ...(item.onBehalfOf ? { assigneeUid: item.onBehalfOf.uid } : {}),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to respond");
      toast({ variant: "success", title: declined.size === 0 ? "Accepted" : "Response sent" });
      load();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to respond" });
    } finally {
      setBusyId(null);
    }
  }

  async function respondHandover(item: AdjustmentItem, response: "ACCEPT" | "DECLINE") {
    setBusyId(ik(item));
    try {
      const res = await fetch(`/api/leave/applications/${item.requestId}/adjustment-response`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ response, declineReason: reasonByRequest[ik(item)], ...(item.onBehalfOf ? { assigneeUid: item.onBehalfOf.uid } : {}) }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to respond");
      toast({ variant: "success", title: response === "ACCEPT" ? "Accepted" : "Declined" });
      load();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to respond" });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        className="mb-0"
        title="Work Adjustments"
        description={teaches
          ? "Accept classes for colleagues on leave, or adjust and swap your own periods."
          : "Accept or decline requests from colleagues who are on leave."}
      />
      {teaches && (
        <SegmentedTabs
          value={tab}
          onChange={(k) => setTab(k as "cover" | "class")}
          options={[
            { key: "cover", label: items.length > 0 ? `Leave Adjustment Requests (${items.length})` : "Leave Adjustment Requests" },
            { key: "class", label: classAsked > 0 ? `Class Adjustments (${classAsked})` : "Class Adjustments" },
          ]}
        />
      )}
      {/* Kept mounted while hidden: its tab shows how many requests are waiting. */}
      {teaches && <div className={tab === "class" ? undefined : "hidden"}><ClassAdjustmentsPanel onAskedCount={setClassAsked} /></div>}
      {teaches && tab !== "cover" ? null : isLoading ? (
        <div className="h-32 rounded-xl border bg-muted animate-shimmer" />
      ) : items.length === 0 ? (
        <Card><CardContent className="p-6 text-center text-sm text-muted-foreground">No leave requests are waiting for your answer.</CardContent></Card>
      ) : (
        <div className="space-y-4">
          {items.map((item) => {
            const periods = item.periods ?? [];
            const declined = declinedKeys[ik(item)]?.size ?? 0;
            const accepted = periods.length - declined;
            const count = (n: number) => `${n} ${n === 1 ? "Period" : "Periods"}`;
            return (
              <Card key={`${ik(item)}-${item.kind}`} className="overflow-hidden">
                <div className="space-y-1 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="min-w-0 break-words text-base font-medium">{item.employeeName}</h2>
                    <Badge variant="outline" className="font-normal">{item.kind === "SUBSTITUTE" ? "Substitute" : "Handover"}</Badge>
                    {item.onBehalfOf && (
                      <Badge variant="outline" className="border-amber-200 bg-amber-50 font-normal text-amber-800">
                        Waiting on {item.onBehalfOf.name || "a colleague"}. You answer for them.
                      </Badge>
                    )}
                  </div>
                  <p className="text-sm text-muted-foreground">
                    On leave {formatDate(item.fromDate)} to {formatDate(item.toDate)} ({item.totalDays} {item.totalDays === 1 ? "day" : "days"})
                    {item.department ? ` · ${item.department}` : ""}
                  </p>
                  {item.reason && <p className="text-sm text-muted-foreground">Reason: {item.reason}</p>}
                  {item.kind === "HANDOVER" && item.handoverNote && <p className="text-sm">Handing over: {item.handoverNote}</p>}
                </div>

                {item.kind === "SUBSTITUTE" && (
                  <div className="divide-y border-t">
                    {periods.map((p) => {
                      const key = `${p.date}|${p.timetableSlotId}`;
                      const isDeclined = declinedKeys[ik(item)]?.has(key) ?? false;
                      return (
                        <label key={key} className="flex min-h-10 cursor-pointer items-start gap-3 px-4 py-3 text-sm hover:bg-muted">
                          <Checkbox className="mt-0.5" checked={!isDeclined} onCheckedChange={() => toggleDeclined(ik(item), key)} />
                          <span className="grid min-w-0 flex-1 gap-1 sm:grid-cols-[8rem_14rem_minmax(0,1fr)] sm:gap-4">
                            <span className="font-medium tabular-nums">{formatDate(new Date(p.date))}</span>
                            <span className="tabular-nums">Period {p.periodNumber}{p.startTime && p.endTime ? ` · ${p.startTime} - ${p.endTime}` : ""}</span>
                            <span className="break-words">{p.sectionName ? `${p.sectionName} · ` : ""}{p.subjectName}</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}

                <div className="space-y-3 border-t p-4">
                  {(item.kind === "HANDOVER" || declined > 0) && (
                    <Textarea
                      value={reasonByRequest[ik(item)] ?? ""}
                      onChange={(e) => setReasonByRequest((prev) => ({ ...prev, [ik(item)]: e.target.value }))}
                      placeholder="Reason for declining (optional)"
                      rows={2}
                    />
                  )}
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-xs text-muted-foreground">
                      {item.kind === "SUBSTITUTE" ? "Untick a period to decline it." : "You will be their point of contact during this leave."}
                    </p>
                    {item.kind === "SUBSTITUTE" ? (
                      <Button className="w-full sm:w-auto" loading={busyId === ik(item)} onClick={() => void submitSubstitute(item)}>
                        {declined === 0 ? `Accept ${count(accepted)}` : accepted === 0 ? `Decline ${count(declined)}` : `Accept ${accepted}, Decline ${declined}`}
                      </Button>
                    ) : (
                      <div className="flex justify-end gap-2">
                        <Button variant="outline" loading={busyId === ik(item)} onClick={() => void respondHandover(item, "DECLINE")}>Decline</Button>
                        <Button loading={busyId === ik(item)} onClick={() => void respondHandover(item, "ACCEPT")}>Accept</Button>
                      </div>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
