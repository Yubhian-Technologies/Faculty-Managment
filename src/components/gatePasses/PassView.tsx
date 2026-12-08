"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/useToast";
import { GATE_PASS_CAPACITY_LABELS } from "@/lib/gatePasses/types";
import { hhmmMinus } from "@/lib/gatePasses/rules";
import { dmy } from "@/lib/utils";
import { actOnPass, fetchPass } from "./api";
import { GatePassStatusBadge } from "./StatusBadge";

// The screen a student shows at the gate. The server decides whether the pass is valid
// (the phone's clock is never trusted); the live IST clock on screen is for the gate staff to read.

const clockText = (ms: number) => new Date(ms).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour12: false });

export function PassView({ id }: { id: string }) {
  const queryClient = useQueryClient();
  const { data: pass, isLoading, error } = useQuery({
    queryKey: ["gate-passes", id], queryFn: () => fetchPass(id), refetchInterval: 30_000, refetchOnWindowFocus: true,
  });

  // Seed the clock from the server's time and keep it running with the phone's elapsed time.
  const offset = useRef(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { if (pass) offset.current = Date.parse(pass.serverTime) - Date.now(); }, [pass]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now() + offset.current), 1000); return () => clearInterval(t); }, []);

  if (isLoading) return <p className="text-sm text-muted-foreground" aria-busy="true">Loading gate pass...</p>;
  if (error || !pass) return <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800" role="alert">{error instanceof Error ? error.message : "Gate pass not found. It may have been deleted."}</p>;

  // A withdrawn pass is not shown as a pass at all (also covers an old link to it).
  if (pass.status === "CANCELLED") {
    return <p className="mx-auto max-w-md rounded-xl border bg-card p-6 text-center text-sm font-medium" role="status">Gate pass cancelled.</p>;
  }

  const notValid = pass.isValidNow
    ? null
    : pass.status !== "APPROVED" ? (pass.status === "PENDING" ? "Waiting for approval" : pass.status === "REJECTED" ? "Rejected" : pass.status === "REVOKED" ? "Revoked" : "Cancelled")
      : pass.isExpired ? "Expired" : `Not valid until ${hhmmMinus(pass.fromTime, pass.graceMinutes ?? 0)}`;

  async function cancel() {
    try {
      await actOnPass(id, "CANCEL");
      toast({ title: "Gate pass cancelled." });
      await queryClient.invalidateQueries({ queryKey: ["gate-passes"] });
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to cancel the gate pass." });
    }
  }

  return (
    <div className="mx-auto max-w-md space-y-3">
      {notValid ? (
        <div className="rounded-xl bg-red-600 px-4 py-3 text-center text-lg font-bold uppercase tracking-wide text-white" role="alert">Not Valid - {notValid}</div>
      ) : (
        <div className="rounded-xl bg-emerald-600 px-4 py-3 text-center text-lg font-bold uppercase tracking-wide text-white">Valid Gate Pass</div>
      )}

      <div className="space-y-4 rounded-xl border bg-card p-5">
        <div className="flex items-center gap-4">
          {pass.photoUrl
            ? /* eslint-disable-next-line @next/next/no-img-element -- a Storage download URL, same as the other student photos */
              <img src={pass.photoUrl} alt={`Photo of ${pass.studentName}`} className="h-24 w-24 rounded-lg border object-cover" />
            : <div className="flex h-24 w-24 items-center justify-center rounded-lg border bg-muted text-xs text-muted-foreground">No Photo</div>}
          <div className="min-w-0">
            <p className="text-xl font-bold leading-tight">{pass.studentName}</p>
            <p className="text-base font-semibold">{pass.rollNumber}</p>
            <p className="text-sm text-muted-foreground">{pass.department}, Year {pass.year}, Section {pass.section}</p>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Date</dt><dd className="font-medium">{dmy(pass.passDate)}</dd>
          <dt className="text-muted-foreground">Valid</dt><dd className="font-medium">{pass.graceMinutes ? `${hhmmMinus(pass.fromTime, pass.graceMinutes)} to ${pass.toTime}` : `${pass.fromTime} to ${pass.toTime}`}</dd>
          {!!pass.graceMinutes && (<><dt className="text-muted-foreground">Grace</dt><dd className="font-medium">May leave {pass.graceMinutes} min before Period {pass.periods?.[0]?.period ?? ""} starts ({pass.fromTime})</dd></>)}
          {!!pass.periods?.length && (<><dt className="text-muted-foreground">Periods</dt><dd className="font-medium">{pass.periods.length === 1 ? `Period ${pass.periods[0].period}` : `Periods ${pass.periods[0].period} to ${pass.periods[pass.periods.length - 1].period}`}</dd></>)}
          <dt className="text-muted-foreground">Reason</dt><dd className="font-medium">{pass.reason}</dd>
          <dt className="text-muted-foreground">Status</dt><dd><GatePassStatusBadge status={pass.status} expired={pass.isExpired} /></dd>
          {pass.status === "APPROVED" && pass.passNumber && (<><dt className="text-muted-foreground">Pass No</dt><dd className="font-mono text-base font-bold">{pass.passNumber}</dd></>)}
          {pass.decidedBy && pass.status === "APPROVED" && (<><dt className="text-muted-foreground">Approved By</dt><dd className="font-medium">{pass.decidedBy.name} ({GATE_PASS_CAPACITY_LABELS[pass.decidedBy.capacity]})</dd></>)}
          {pass.remark && (<><dt className="text-muted-foreground">Remark</dt><dd>{pass.remark}</dd></>)}
        </dl>

        <p className="rounded-lg bg-muted py-2 text-center font-mono text-2xl tabular-nums" aria-label="Current time in IST">{clockText(now)}</p>
      </div>

      {pass.canWithdraw && <Button variant="outline" className="w-full" onClick={cancel}>{pass.status === "APPROVED" ? "Withdraw Gate Pass" : "Cancel Gate Pass"}</Button>}
      {pass.status === "APPROVED" && !!pass.periods?.length && (
        <p className="text-center text-xs text-muted-foreground">
          {pass.canWithdraw
            ? "Withdrawing part-way through frees the periods that have not started. Periods already started stay marked absent."
            : "This pass is over. Its periods stay marked absent."}
        </p>
      )}
    </div>
  );
}
