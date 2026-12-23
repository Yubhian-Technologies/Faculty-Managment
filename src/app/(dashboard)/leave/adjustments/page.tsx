"use client";

import { useEffect, useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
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
    <div className="max-w-3xl flex flex-col gap-6">
      <div className="order-1">
        <PageHeader
          title="Work Adjustments"
          description={teaches
            ? "Manage class adjustments and period swaps with colleagues, and respond to requests for class substitutions or leave-period responsibilities."
            : "Requests from colleagues to cover a class or act as their point of contact while they are on leave."}
        />
      </div>
      {teaches && <div className="order-3"><ClassAdjustmentsPanel /></div>}
      {/* Requests waiting for the person's answer come first (right under the title); with nothing waiting this block sits below the class adjustments. */}
      <div className={`space-y-3 ${teaches && items.length > 0 ? "order-2" : "order-4"}`}>
      {teaches && <h2 className="text-sm font-semibold">Leave Cover Requests{items.length > 0 ? ` (${items.length})` : ""}</h2>}
      {isLoading ? (
        <div className="h-32 rounded-lg border bg-muted/30 animate-pulse" />
      ) : items.length === 0 ? (
        <Card><CardContent className="py-12 text-center text-sm text-muted-foreground">Nothing pending your response.</CardContent></Card>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <Card key={`${ik(item)}-${item.kind}`}>
              <CardContent className="p-4 space-y-3">
                <div>
                  <p className="text-sm font-medium flex items-center gap-1.5">
                    {item.employeeName}
                    <Badge variant="outline" className="text-[10px] px-1.5 py-0 font-normal">
                      {item.kind === "SUBSTITUTE" ? "Substitute" : "Handover"}
                    </Badge>
                    {item.onBehalfOf && (
                      <Badge variant="outline" className="text-[10px] px-1.5 py-0 font-normal border-violet-300 text-violet-800">
                        Waiting on {item.onBehalfOf.name || "a colleague"} - answer on their behalf
                      </Badge>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {formatDate(item.fromDate)} - {formatDate(item.toDate)} · {item.totalDays} day(s)
                    {item.department ? ` · ${item.department}` : ""}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">{item.reason}</p>
                  {item.kind === "HANDOVER" && item.handoverNote && (
                    <p className="text-xs text-muted-foreground mt-0.5">Handing over: {item.handoverNote}</p>
                  )}
                </div>

                {item.kind === "SUBSTITUTE" ? (
                  <>
                    <p className="text-xs text-muted-foreground">Unselect any period you cannot cover; the others are accepted.</p>
                    <div className="space-y-1.5 rounded-lg border p-3">
                      {(item.periods ?? []).map((p) => {
                        const key = `${p.date}|${p.timetableSlotId}`;
                        const isDeclined = declinedKeys[ik(item)]?.has(key) ?? false;
                        return (
                          <label key={key} className="flex items-center gap-2 text-sm">
                            <Checkbox checked={!isDeclined} onCheckedChange={() => toggleDeclined(ik(item), key)} />
                            <span>
                              {p.subjectName}{p.sectionName ? ` · ${p.sectionName}` : ""} · {formatDate(new Date(p.date))} P{p.periodNumber}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                    {(declinedKeys[ik(item)]?.size ?? 0) > 0 && (
                      <Textarea
                        value={reasonByRequest[ik(item)] ?? ""}
                        onChange={(e) => setReasonByRequest((prev) => ({ ...prev, [ik(item)]: e.target.value }))}
                        placeholder="Reason for the declined period(s) (optional)"
                        rows={2}
                      />
                    )}
                    <div className="flex justify-end">
                      <Button size="sm" loading={busyId === ik(item)} onClick={() => void submitSubstitute(item)}>
                        {(declinedKeys[ik(item)]?.size ?? 0) === 0 ? "Accept All" : "Submit Response"}
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    <Textarea
                      value={reasonByRequest[ik(item)] ?? ""}
                      onChange={(e) => setReasonByRequest((prev) => ({ ...prev, [ik(item)]: e.target.value }))}
                      placeholder="Reason if declining (optional)"
                      rows={2}
                    />
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" size="sm" loading={busyId === ik(item)} onClick={() => void respondHandover(item, "DECLINE")}>Decline</Button>
                      <Button size="sm" loading={busyId === ik(item)} onClick={() => void respondHandover(item, "ACCEPT")}>Accept</Button>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      </div>
    </div>
  );
}
