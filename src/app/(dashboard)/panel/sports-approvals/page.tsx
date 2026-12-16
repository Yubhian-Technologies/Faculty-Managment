"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { CheckCircle2, Loader2, Trophy, XCircle } from "lucide-react";
import type { SportsEventParticipant } from "@/types";

export default function ClassTeacherSportsApprovalsPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [requests, setRequests] = useState<SportsEventParticipant[]>([]);
  const [remarksMap, setRemarksMap] = useState<Record<string, string>>({});
  const [actingId, setActingId] = useState<string | null>(null);

  const loadRequests = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/college/sports/approvals");
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load sports requests.");
      setRequests(json.participantRequests ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load requests.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  const handleDecision = async (id: string, decision: "APPROVED" | "REJECTED") => {
    setActingId(id);
    setError("");
    setSuccess("");
    try {
      const res = await fetch(`/api/college/sports/approvals/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "PARTICIPANT",
          decision,
          remarks: remarksMap[id] || "",
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to update request.");
      setSuccess(
        decision === "APPROVED"
          ? "Approved! Student On-Duty has been automatically recorded for the event dates."
          : "Sports event request rejected."
      );
      await loadRequests();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed.");
    } finally {
      setActingId(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-14 text-slate-500">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Loading Sports Requests...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Class Teacher Sports Requests</h1>
        <p className="text-sm text-slate-600">
          Review VP-endorsed sports event requests for students in your Class Incharge section(s). Approving applies On-Duty automatically.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
      )}
      {success && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          {success}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Trophy className="h-5 w-5 text-amber-600" /> Student Requests ({requests.length})
          </CardTitle>
          <CardDescription>Only requests already approved by the Vice Principal appear here.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {requests.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">
              No VP-approved sports requests for your section(s).
            </p>
          ) : (
            requests.map((r) => {
              const pending = r.status === "PENDING_CLASS_TEACHER";
              return (
                <div
                  key={r.id}
                  className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 p-4 sm:flex-row sm:items-center"
                >
                  <div className="space-y-0.5 text-sm">
                    <p className="font-semibold text-slate-900">
                      {r.studentName} ({r.rollNumber}) · {r.department} Y{r.year}-{r.sectionName}
                    </p>
                    <p className="text-xs text-slate-600">
                      Event: <strong>{r.eventTitle}</strong> ({r.gameName}) · {r.fromDate} to {r.toDate}
                      {r.venue ? ` · ${r.venue}` : ""}
                    </p>
                    {r.vpDecision && (
                      <p className="text-xs text-emerald-700">
                        VP Approved by {r.vpDecision.byName}
                        {r.vpDecision.remarks ? ` ("${r.vpDecision.remarks}")` : ""}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {pending ? (
                      <>
                        <Input
                          placeholder="Remarks (optional)"
                          value={remarksMap[r.id] ?? ""}
                          onChange={(e) => setRemarksMap((p) => ({ ...p, [r.id]: e.target.value }))}
                          className="h-8 w-44 text-xs"
                        />
                        <Button
                          size="sm"
                          disabled={actingId === r.id}
                          onClick={() => void handleDecision(r.id, "APPROVED")}
                        >
                          <CheckCircle2 className="mr-1 h-4 w-4" /> Approve & Mark OD
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={actingId === r.id}
                          onClick={() => void handleDecision(r.id, "REJECTED")}
                        >
                          <XCircle className="mr-1 h-4 w-4" /> Reject
                        </Button>
                      </>
                    ) : (
                      <Badge variant={r.status === "APPROVED" ? "default" : "destructive"}>
                        {r.status}
                        {r.onDutyApplied ? " · On Duty Applied" : ""}
                      </Badge>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    </div>
  );
}

