"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CircleX, Clock, Info, type LucideIcon } from "lucide-react";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { toast } from "@/hooks/useToast";
import { GATE_PASS_CAPACITY_LABELS, type GatePassView } from "@/lib/gatePasses/types";
import { hhmmMinus } from "@/lib/gatePasses/rules";
import { cn, dmy, formatTime12h } from "@/lib/utils";
import { actOnPass, fetchPass } from "./api";
import { absentNote, isConfirmed, periodsText, permissionNote, recheckEvery, withdrawText } from "./format";

// The screen a student shows at the gate. The server decides whether the pass is valid
// (the phone's clock is never trusted); the live IST clock on screen is for the gate staff to read.

const clockText = (ms: number) => new Date(ms).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true }).toUpperCase();

const TONE = {
  good: "border-emerald-200 bg-emerald-50 text-emerald-800",
  wait: "border-amber-200 bg-amber-50 text-amber-800",
  bad: "border-red-200 bg-red-50 text-red-800",
};

/** The one thing the gate staff and the student must read first: may this student leave now, and if not, why. */
function verdictOf(pass: GatePassView, leaveFrom: string, confirmed: boolean): { tone: keyof typeof TONE; icon: LucideIcon; title: string; text: string } {
  // Offline, the re-check just waits: the last answer stays on screen although the pass may be revoked or over by now.
  if (pass.isValidNow && !confirmed) return { tone: "wait", icon: Clock, title: "Not Confirmed", text: "Unable to check this pass. Connect to the internet; it updates by itself." };
  if (pass.isValidNow) return { tone: "good", icon: CircleCheck, title: "Valid Gate Pass", text: `The student may leave until ${formatTime12h(pass.toTime)}.` };
  const no = (text: string, tone: "wait" | "bad" = "bad") => ({ tone, icon: tone === "wait" ? Clock : CircleX, title: "Not Valid", text });
  switch (pass.status) {
    case "APPROVED": return pass.isExpired ? no(`This pass ended at ${formatTime12h(pass.toTime)} on ${dmy(pass.passDate)}.`) : no(`Approved, but it starts at ${leaveFrom}.`, "wait");
    case "REJECTED": return no("The request was rejected.");
    case "REVOKED": return no("The pass was revoked after it was approved.");
    case "PENDING": if (!pass.isExpired) return no(`Waiting for approval. The request expires at ${formatTime12h(pass.fromTime)} if nobody decides.`, "wait");
  }
  return no("The request expired because nobody decided in time.");
}

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="grid grid-cols-3 gap-3 py-3 text-sm">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="col-span-2 min-w-0 break-words font-medium">{children}</dd>
  </div>
);

const TimeBox = ({ label, time, hint }: { label: string; time: string; hint?: string }) => (
  <div className="rounded-md border bg-muted p-3">
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className="text-lg font-semibold tabular-nums">{time}</p>
    {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
  </div>
);

export function PassView({ id }: { id: string }) {
  const queryClient = useQueryClient();
  const { data: pass, isLoading, error, refetch, isFetching, dataUpdatedAt } = useQuery({
    queryKey: ["gate-passes", id], queryFn: () => fetchPass(id), 
    refetchInterval: (query) => recheckEvery(query.state.data), refetchOnWindowFocus: (query) => recheckEvery(query.state.data) !== false,
    refetchOnMount: (query) => (recheckEvery(query.state.data) !== false ? "always" : true), // never open on an old answer while it can still change
  });

  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  // Seed the clock from the server's time and keep it running with the phone's elapsed time.
  const offset = useRef(0);
  const [now, setNow] = useState(() => Date.now());
  const [phoneNow, setPhoneNow] = useState(() => Date.now()); // compared with dataUpdatedAt, which is the phone's time too
  // The same wait measured without the phone's clock, which can be set back while offline to keep an old answer looking new.
  const answeredAt = useRef(0);
  const [waited, setWaited] = useState(0);
  // serverTime belongs to the moment the answer arrived, which can be a while ago when the page opens on a kept answer.
  useEffect(() => { if (pass) { offset.current = Date.parse(pass.serverTime) - dataUpdatedAt; answeredAt.current = performance.now(); } }, [pass, dataUpdatedAt]);
  useEffect(() => {
    const t = setInterval(() => { const at = Date.now(); setPhoneNow(at); setNow(at + offset.current); setWaited(performance.now() - answeredAt.current); }, 1000);
    return () => clearInterval(t);
  }, []);

  if (isLoading) return <div className="h-96 animate-shimmer rounded-xl border bg-muted" aria-busy="true" aria-label="Loading gate pass" />;
  // Also when a re-check fails: a pass that can't be confirmed is never left on screen as valid.
  if (error || !pass) {
    return (
      <Card className="space-y-4 p-6 text-center" role="alert">
        <p className="text-sm text-destructive">{error instanceof TypeError ? "Unable to load the gate pass. Check the internet connection and try again." : error instanceof Error ? error.message : "Gate pass not found. It may have been deleted."}</p>
        <Button variant="outline" loading={isFetching} disabled={isFetching} onClick={() => refetch()}>Try Again</Button>
      </Card>
    );
  }

  // A withdrawn pass is not shown as a pass at all (also covers an old link to it).
  if (pass.status === "CANCELLED") {
    return (
      <Card className="space-y-4 p-6 text-center" role="status">
        <p className="text-sm font-medium">Gate pass cancelled.</p>
        <Button asChild variant="outline"><Link href="/student/gate-pass">Go to Gate Pass</Link></Button>
      </Card>
    );
  }

  const approved = pass.status === "APPROVED";
  const grace = pass.graceMinutes ?? 0;
  const leaveFrom = formatTime12h(hhmmMinus(pass.fromTime, grace));
  const confirmed = isConfirmed(phoneNow - dataUpdatedAt, waited);
  const verdict = verdictOf(pass, leaveFrom, confirmed);
  const attendance = approved ? [permissionNote(pass), absentNote(pass)].filter(Boolean).join(" ") : "";
  const decided = pass.status === "REJECTED" ? "Rejected By" : pass.status === "REVOKED" ? "Revoked By" : "Approved By";

  async function cancel() {
    setBusy(true);
    try {
      await actOnPass(id, "CANCEL");
      setConfirming(false);
      toast({ title: "Gate pass cancelled." });
      await queryClient.invalidateQueries({ queryKey: ["gate-passes"] });
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to cancel the gate pass." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card className="overflow-hidden">
        <div className={cn("flex items-center gap-3 border-b p-4", TONE[verdict.tone])} role={verdict.tone === "good" ? "status" : "alert"}>
          <verdict.icon className="size-10 shrink-0" aria-hidden />
          <div className="min-w-0">
            <p className="text-2xl font-semibold tracking-tight">{verdict.title}</p>
            <p className="text-sm">{verdict.text}</p>
          </div>
        </div>

        <div className="space-y-4 p-4 sm:p-6">
          <div className="flex items-center gap-4">
            {pass.photoUrl
              ? /* eslint-disable-next-line @next/next/no-img-element -- a Storage download URL, same as the other student photos */
                <img src={pass.photoUrl} alt={`Photo of ${pass.studentName}`} className="h-28 w-24 shrink-0 rounded-md border object-cover" />
              : <div className="flex h-28 w-24 shrink-0 items-center justify-center rounded-md border bg-muted text-xs text-muted-foreground">No Photo</div>}
            <div className="min-w-0 space-y-1">
              <p className="break-words text-lg font-semibold tracking-tight">{pass.studentName}</p>
              <p className="text-base font-medium tabular-nums">{pass.rollNumber}</p>
              <p className="text-sm text-muted-foreground">{pass.department}</p>
              <p className="text-sm text-muted-foreground">Year {pass.year}, Section {pass.section}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <TimeBox label="Leave From" time={leaveFrom} hint={grace > 0 ? `${grace} min before class` : undefined} />
            <TimeBox label="Valid Until" time={formatTime12h(pass.toTime)} hint={grace > 0 ? "End of last period" : undefined} />
          </div>

          <dl className="divide-y border-y">
            {approved && pass.passNumber && <Row label="Pass No"><span className="font-mono">{pass.passNumber}</span></Row>}
            <Row label="Date">{dmy(pass.passDate)}</Row>
            {!!pass.periods?.length && <Row label="Periods">{periodsText(pass.periods.map((p) => p.period))}</Row>}
            <Row label="Reason">{pass.reason}</Row>
            {pass.decidedBy && <Row label={decided}>{pass.decidedBy.name} ({GATE_PASS_CAPACITY_LABELS[pass.decidedBy.capacity]})</Row>}
            {pass.remark && <Row label="Remark">{pass.remark}</Row>}
          </dl>

          {/* Moves every second, so a screenshot is easy to tell from the live pass. */}
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="text-muted-foreground">Time Now</span>
            <span className="font-mono text-lg font-semibold tabular-nums" aria-label="Current time in IST">{clockText(now)}</span>
          </div>
        </div>
      </Card>

      {attendance && (
        <div className="flex items-start gap-2 rounded-xl border bg-card p-4 text-sm">
          <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0"><p className="font-medium">Attendance</p><p className="text-muted-foreground">{attendance}</p></div>
        </div>
      )}

      {pass.canWithdraw && (
        <Button variant="outline" className="w-full text-destructive hover:text-destructive" onClick={() => setConfirming(true)}>{approved ? "Withdraw Gate Pass" : "Cancel Request"}</Button>
      )}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={approved ? "Withdraw Gate Pass?" : "Cancel Request?"}
        description={withdrawText(pass)}
        confirmLabel={approved ? "Withdraw" : "Cancel Request"}
        cancelLabel="Keep It"
        variant="destructive"
        loading={busy}
        onConfirm={cancel}
      />
    </div>
  );
}
