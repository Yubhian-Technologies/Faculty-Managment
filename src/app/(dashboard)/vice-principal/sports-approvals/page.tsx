"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { CheckCircle2, Loader2, ShieldCheck, Trophy, XCircle } from "lucide-react";
import type { SportsEvent, SportsEventParticipant } from "@/types";

export default function VicePrincipalSportsApprovalsPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [budgets, setBudgets] = useState<SportsEvent[]>([]);
  const [participants, setParticipants] = useState<SportsEventParticipant[]>([]);
  const [remarksMap, setRemarksMap] = useState<Record<string, string>>({});
  const [actingId, setActingId] = useState<string | null>(null);

  const loadApprovals = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/college/sports/approvals");
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load sports approvals.");
      setBudgets(json.budgetRequests ?? []);
      setParticipants(json.participantRequests ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load approvals.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadApprovals();
  }, [loadApprovals]);

  const handleDecision = async (
    id: string,
    kind: "BUDGET" | "PARTICIPANT",
    decision: "APPROVED" | "REJECTED"
  ) => {
    setActingId(`${kind}_${id}`);
    setError("");
    setSuccess("");
    try {
      const res = await fetch(`/api/college/sports/approvals/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, decision, remarks: remarksMap[`${kind}_${id}`] || "" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Action failed.");
      setSuccess(
        kind === "BUDGET"
          ? `Event budget ${decision.toLowerCase()}.`
          : `Student request ${decision === "APPROVED" ? "forwarded to Class Teacher" : "rejected"}.`
      );
      await loadApprovals();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed.");
    } finally {
      setActingId(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-14 text-slate-500">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Loading Sports Approvals...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Sports Event & Budget Approvals</h1>
        <p className="text-sm text-slate-600">
          Review 2-row sports event budgets (VP-only approval) and endorse student event nominations before forwarding to Class Teachers.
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
            <Trophy className="h-5 w-5 text-amber-600" /> Event Budget Requests ({budgets.length})
          </CardTitle>
          <CardDescription>Budgets show Students Affording and College Affording breakdown.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {budgets.length === 0 ? (
            <p className="text-sm text-slate-500">No sports event budgets submitted by your college yet.</p>
          ) : (
            budgets.map((ev) => {
              const key = `BUDGET_${ev.id}`;
              const pending = ev.budgetApproval.status === "PENDING_VP";
              return (
                <div key={ev.id} className="space-y-3 rounded-lg border border-slate-200 p-4">
                  <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
                    <div>
                      <p className="font-semibold text-slate-900">
                        {ev.title} <span className="text-xs font-normal text-slate-500">({ev.gameName})</span>
                      </p>
                      <p className="text-xs text-slate-600">
                        {ev.fromDate} to {ev.toDate}
                        {ev.venue ? ` · ${ev.venue}` : ""} · Submitted by {ev.createdByName}
                      </p>
                    </div>
                    <Badge
                      variant={
                        ev.budgetApproval.status === "APPROVED"
                          ? "default"
                          : ev.budgetApproval.status === "REJECTED"
                            ? "destructive"
                            : "secondary"
                      }
                    >
                      {ev.budgetApproval.status}
                    </Badge>
                  </div>

                  <div className="overflow-x-auto rounded border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600">
                        <tr>
                          <th className="px-3 py-2">Category</th>
                          <th className="px-3 py-2">Amount (Rs.)</th>
                          <th className="px-3 py-2">Remarks</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr className="border-t border-slate-100">
                          <td className="px-3 py-1.5 font-medium">Students Affording</td>
                          <td className="px-3 py-1.5">{ev.budget.studentsAffording.amount}</td>
                          <td className="px-3 py-1.5 text-slate-600">{ev.budget.studentsAffording.remarks || "-"}</td>
                        </tr>
                        <tr className="border-t border-slate-100">
                          <td className="px-3 py-1.5 font-medium">College Affording</td>
                          <td className="px-3 py-1.5">{ev.budget.collegeAffording.amount}</td>
                          <td className="px-3 py-1.5 text-slate-600">{ev.budget.collegeAffording.remarks || "-"}</td>
                        </tr>
                        <tr className="border-t border-slate-200 bg-slate-50 font-semibold">
                          <td className="px-3 py-1.5">Total</td>
                          <td className="px-3 py-1.5">{ev.budget.totalAmount}</td>
                          <td className="px-3 py-1.5 text-slate-600">{ev.budgetApproval.remarks || ""}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  {pending && (
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <Input
                        placeholder="VP remarks (optional)"
                        value={remarksMap[key] ?? ""}
                        onChange={(e) => setRemarksMap((p) => ({ ...p, [key]: e.target.value }))}
                        className="sm:max-w-xs"
                      />
                      <Button
                        size="sm"
                        disabled={actingId === key}
                        onClick={() => void handleDecision(ev.id, "BUDGET", "APPROVED")}
                      >
                        <CheckCircle2 className="mr-1 h-4 w-4" /> Approve Budget
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={actingId === key}
                        onClick={() => void handleDecision(ev.id, "BUDGET", "REJECTED")}
                      >
                        <XCircle className="mr-1 h-4 w-4" /> Reject
                      </Button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="h-5 w-5 text-emerald-600" /> Student Event Nominations ({participants.length})
          </CardTitle>
          <CardDescription>
            Students from your college nominated for location sports events. Approval forwards to the student&apos;s Class Teacher for On-Duty marking.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {participants.length === 0 ? (
            <p className="text-sm text-slate-500">No student nominations pending or recorded.</p>
          ) : (
            participants.map((p) => {
              const key = `PARTICIPANT_${p.id}`;
              const pending = p.status === "PENDING_VP";
              return (
                <div
                  key={p.id}
                  className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 p-3 sm:flex-row sm:items-center"
                >
                  <div className="space-y-0.5 text-sm">
                    <p className="font-semibold text-slate-900">
                      {p.studentName} ({p.rollNumber}) · {p.department} Y{p.year}-{p.sectionName}
                    </p>
                    <p className="text-xs text-slate-600">
                      {p.eventTitle} ({p.gameName}) · {p.fromDate} to {p.toDate} · Class Teacher:{" "}
                      {p.classTeacherName || "Unassigned"}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {pending ? (
                      <>
                        <Input
                          placeholder="Remarks"
                          value={remarksMap[key] ?? ""}
                          onChange={(e) => setRemarksMap((pMap) => ({ ...pMap, [key]: e.target.value }))}
                          className="h-8 w-40 text-xs"
                        />
                        <Button
                          size="sm"
                          disabled={actingId === key}
                          onClick={() => void handleDecision(p.id, "PARTICIPANT", "APPROVED")}
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={actingId === key}
                          onClick={() => void handleDecision(p.id, "PARTICIPANT", "REJECTED")}
                        >
                          Reject
                        </Button>
                      </>
                    ) : (
                      <Badge
                        variant={
                          p.status === "APPROVED"
                            ? "default"
                            : p.status === "REJECTED"
                              ? "destructive"
                              : "secondary"
                        }
                      >
                        {p.status}
                        {p.onDutyApplied ? " · On Duty Marked" : ""}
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

