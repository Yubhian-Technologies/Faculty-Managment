"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import type { UnitHead, UnitMember, UnitMemberRequest } from "@/types/functionalUnit";
import { fuApi, personLine, statusText } from "./client";

// HOD (/hod/functional-units) and Principal / VP (/principal/functional-units): approve or reject the requests to add
// people of this college to a Functional Unit, and see who of the college is in which unit.

interface CollegeView {
  requests: (UnitMemberRequest & { canDecide: boolean })[];
  members: UnitMember[];
  heads: (UnitHead & { unitId: string; unitName: string })[];
  decider: "HOD" | "PRINCIPAL" | null;
}

export function UnitRequestsInbox() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["functional-units", "college"], queryFn: () => fuApi<CollegeView>("/api/college/functional-units?view=college") });
  const v = q.data;
  const description = v?.decider === "HOD"
    ? "Requests to add your department's faculty, staff and students to a Functional Unit. Your release is final for a college unit (Exam Cell, Library ...); for a campus unit a faculty member then goes to the Principal or Vice Principal."
    : "Requests to add this college's faculty, staff and students to a Functional Unit, and who is in which unit.";
  return (
    <div className="space-y-5">
      <PageHeader title="Functional Units" description={description} />
      {q.isLoading && <div className="h-32 animate-pulse rounded-lg bg-muted" />}
      {q.isError && <p className="text-sm text-destructive">{(q.error as Error).message}</p>}
      {v && (
        <>
          <Card>
            <CardHeader><CardTitle className="text-base">Waiting for Approval ({v.requests.length})</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {v.requests.length === 0 ? <p className="text-sm text-muted-foreground">Nothing is waiting.</p>
                : v.requests.map((r) => <RequestRow key={r.id} r={r} onDone={() => qc.invalidateQueries({ queryKey: ["functional-units"] })} />)}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-base">In a Unit ({v.heads.length + v.members.length})</CardTitle></CardHeader>
            <CardContent>
              {v.heads.length + v.members.length === 0 ? <p className="text-sm text-muted-foreground">No one yet.</p> : (
                <div className="divide-y rounded-md border text-sm">
                  {v.heads.map((h) => <div key={`h-${h.unitId}`} className="px-3 py-2">{h.name} · {h.department} · <b>Head</b> of {h.unitName}</div>)}
                  {v.members.map((m) => <div key={m.id} className="px-3 py-2">{personLine(m.person)} · {m.unitName}</div>)}
                </div>
              )}
              <p className="mt-2 text-xs text-muted-foreground">Their leave and permissions go to the unit head; you see them read-only. Faculty stay in their department for classes and timetable.</p>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

function RequestRow({ r, onDone }: { r: UnitMemberRequest & { canDecide: boolean }; onDone: () => void }) {
  const [remarks, setRemarks] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const decide = async (action: "APPROVE" | "REJECT") => {
    setBusy(true);
    try {
      await fuApi(`/api/college/functional-units/requests/${r.id}`, "POST", { action, remarks, expectedVersion: r.version });
      toast({ title: action === "APPROVE" ? "Request approved." : "Request rejected." });
      onDone();
    } catch (e) { toast({ title: (e as Error).message, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <div className="space-y-2 rounded-md border p-3 text-sm">
      <div className="font-medium">{personLine(r.person)}</div>
      <div className="text-muted-foreground">
        {r.purpose === "HEAD" ? "To head" : "To join"} {r.unitName}{r.collegeUnit ? " (college unit)" : ""}{r.parentUnitName ? ` (in ${r.parentUnitName})` : ""} · asked by {r.requestedBy.name || "Campus Administration"} · {statusText(r.status)}
      </div>
      {r.history.filter((h) => h.action === "HOD_APPROVED").map((h, i) => <div key={i} className="text-xs text-muted-foreground">HOD approved: {h.byName}</div>)}
      {r.canDecide && (rejecting ? (
        <div className="space-y-2">
          <Textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Reason for rejecting" rows={2} />
          <div className="flex gap-2">
            <Button size="sm" variant="destructive" disabled={busy || remarks.trim().length < 3} onClick={() => decide("REJECT")}>Reject</Button>
            <Button size="sm" variant="outline" onClick={() => setRejecting(false)}>Back</Button>
          </div>
        </div>
      ) : (
        <div className="flex gap-2">
          <Button size="sm" disabled={busy} onClick={() => decide("APPROVE")}>Approve</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setRejecting(true)}>Reject</Button>
        </div>
      ))}
    </div>
  );
}
