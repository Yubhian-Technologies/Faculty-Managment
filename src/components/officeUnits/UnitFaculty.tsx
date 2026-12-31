"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2, UserPlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/shared/EmptyState";
import { PersonPicker } from "@/components/functionalUnits/FunctionalUnitsHome";
import { fuApi, personLine, requestSentText, statusText } from "@/components/functionalUnits/client";
import { toast } from "@/hooks/useToast";
import { formatDate } from "@/lib/utils";
import type { FunctionalUnit, UnitMember, UnitMemberRequest } from "@/types/functionalUnit";

// My Unit > Faculty: the head of an office unit (Exam Cell, Library ...) requests faculty from their HOD; once the HOD
// releases them, their leave, permissions and attendance come to this head. Server: lib/functionalUnits/officeFaculty.ts.

interface View { unit: FunctionalUnit | null; members?: UnitMember[]; requests?: UnitMemberRequest[] }
const UNIT_API = "/api/college/functional-units";

export function UnitFaculty({ office }: { office: string }) {
  const qc = useQueryClient();
  const key = ["office-unit-faculty", office];
  const q = useQuery({ queryKey: key, queryFn: () => fuApi<View>(`/api/college/office-units/faculty?unit=${encodeURIComponent(office)}`) });
  const [adding, setAdding] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: key });

  const unitId = async (): Promise<string> => {
    if (q.data?.unit) return q.data.unit.id;
    const made = await fuApi<{ unit: FunctionalUnit }>("/api/college/office-units/faculty", "POST", { unit: office });
    return made.unit.id;
  };
  const act = async (body: Record<string, unknown>, done: string | ((r: Record<string, unknown>) => string)) => {
    try {
      const id = await unitId();
      const r = await fuApi<Record<string, unknown>>(`${UNIT_API}/${id}`, "POST", body);
      toast({ title: typeof done === "string" ? done : done(r) });
      await refresh();
      return true;
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); return false; }
  };

  if (q.isLoading) return <div className="h-24 animate-pulse rounded-lg border bg-muted/40" />;
  if (q.isError) return <EmptyState title="Unable to load the faculty." description={(q.error as Error).message} action={<Button variant="outline" onClick={() => void q.refetch()}>Try Again</Button>} />;
  const members = (q.data?.members ?? []).filter((m) => m.person.kind === "FACULTY");
  const requests = (q.data?.requests ?? []).filter((r) => r.person.kind === "FACULTY");
  const unit = q.data?.unit ?? null;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base">{office} Faculty ({members.length})</CardTitle>
        {!adding && <Button size="sm" onClick={() => setAdding(true)}><UserPlus className="mr-1 h-4 w-4" />Request Faculty</Button>}
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Request a faculty member from their department. Their HOD approves the release; they keep their classes and department, and their leave, permissions and attendance come to you.
        </p>

        {adding && (
          <div className="space-y-2">
            <PersonPicker api={UNIT_API} unitId={unit?.id} kinds={["FACULTY"]} label="Request Faculty"
              onPick={async (p) => {
                const ok = await act({ action: "REQUEST", purpose: "MEMBER", kind: p.kind, collegeId: p.collegeId, recordId: p.recordId },
                  (r) => requestSentText((r.request as { status?: UnitMemberRequest["status"] } | undefined)?.status));
                if (ok) setAdding(false);
                return ok;
              }} />
            <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>Cancel</Button>
          </div>
        )}

        {requests.length > 0 && (
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-foreground">Waiting for the HOD ({requests.length})</h3>
            <div className="divide-y rounded-md border">
              {requests.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                  <span>{personLine(r.person)} · <span className="text-muted-foreground">{statusText(r.status)}</span></span>
                  <Button variant="ghost" size="sm" onClick={() => void act({ action: "CANCEL_REQUEST", collegeId: r.collegeId, requestId: r.id }, "Request withdrawn.")}><X className="mr-1 h-4 w-4" />Withdraw</Button>
                </div>
              ))}
            </div>
          </section>
        )}

        {members.length === 0 ? <p className="text-sm text-muted-foreground">No faculty in {office} yet.</p> : (
          <div className="divide-y rounded-md border">
            {members.map((m) => (
              <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span>{personLine(m.person)} <span className="text-xs text-muted-foreground">since {formatDate(new Date(`${m.from}T00:00:00+05:30`))}</span></span>
                <Button variant="ghost" size="sm" onClick={() => { if (confirm(`Release ${m.person.name} back to their department?`)) void act({ action: "REMOVE_MEMBER", memberId: m.id }, "Faculty member released."); }}>
                  <Trash2 className="mr-1 h-4 w-4" />Release
                </Button>
              </div>
            ))}
          </div>
        )}

        {unit && (
          <p className="text-xs text-muted-foreground">
            Their leave and permission requests: <Link className="font-medium text-primary hover:underline" href="/functional-units/leave">Leave Approvals</Link> and <Link className="font-medium text-primary hover:underline" href="/functional-units/permissions">Permissions</Link>; their attendance: <Link className="font-medium text-primary hover:underline" href="/functional-units/attendance">Unit Attendance</Link>.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
