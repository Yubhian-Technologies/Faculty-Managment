"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, FileText, Percent, Save, Send } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/hooks/useToast";
import { formatDate } from "@/lib/utils";
import type { BudgetCycle, BudgetRequest } from "@/types";

interface SalaryHikeConfig {
  academicYear: string;
  defaultHikePercent: number;
  departmentHikes: Record<string, number>;
}

export function OfficeBudgetControlPanel({
  activeCycle,
  onCycleUpdated,
}: {
  activeCycle: BudgetCycle | null;
  onCycleUpdated: () => void;
}) {
  const router = useRouter();
  const [departments, setDepartments] = useState<string[]>([]);
  const [defaultHike, setDefaultHike] = useState<string>("0");
  const [deptHikes, setDeptHikes] = useState<Record<string, string>>({});
  const [requests, setRequests] = useState<BudgetRequest[]>([]);
  const [isSavingHike, setIsSavingHike] = useState(false);
  const [isSharing, setIsSharing] = useState(false);

  const academicYear = activeCycle?.financialYear?.trim() || "";

  async function fetchControls(signal?: { cancelled: boolean }) {
    if (!academicYear) return;
    try {
      const [hikeRes, reqRes] = await Promise.all([
        fetch(`/api/college/budget-salary-hikes?academicYear=${encodeURIComponent(academicYear)}`),
        fetch("/api/college/budget-requests/consolidated"),
      ]);
      if (signal?.cancelled) return;
      if (hikeRes.ok) {
        const d = (await hikeRes.json()) as { config: SalaryHikeConfig; departments: string[] };
        if (signal?.cancelled) return;
        setDepartments(d.departments ?? []);
        setDefaultHike(String(d.config?.defaultHikePercent ?? 0));
        const map: Record<string, string> = {};
        for (const dept of d.departments ?? []) {
          if (Object.prototype.hasOwnProperty.call(d.config?.departmentHikes ?? {}, dept)) {
            map[dept] = String(d.config.departmentHikes[dept]);
          } else {
            map[dept] = "";
          }
        }
        setDeptHikes(map);
      }
      if (reqRes.ok) {
        const r = (await reqRes.json()) as { requests?: BudgetRequest[] };
        if (signal?.cancelled) return;
        setRequests((r.requests ?? []).filter((it) => !it.isEmergency && it.budgetCycleId === activeCycle?.id));
      }
    } catch {
      // keep existing state on transient fetch error
    }
  }

  useEffect(() => {
    const signal = { cancelled: false };
    if (!academicYear) return;
    void Promise.resolve().then(() => fetchControls(signal));
    return () => {
      signal.cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [academicYear, activeCycle?.id]);

  if (!activeCycle) return null;

  async function saveSalaryHikes() {
    setIsSavingHike(true);
    try {
      const numericDeptHikes: Record<string, number> = {};
      for (const [dept, val] of Object.entries(deptHikes)) {
        const trimmed = val.trim();
        if (trimmed !== "" && Number.isFinite(Number(trimmed))) {
          numericDeptHikes[dept] = Number(trimmed);
        }
      }
      const res = await fetch("/api/college/budget-salary-hikes", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          academicYear,
          defaultHikePercent: Number(defaultHike) || 0,
          departmentHikes: numericDeptHikes,
        }),
      });
      const data = (await res.json()) as { error?: string; updatedRequests?: number };
      if (!res.ok) throw new Error(data.error ?? "Unable to save hike %");
      toast({
        variant: "success",
        title: "Salary Hike % saved",
        description: `Recalculated staff salaries across ${data.updatedRequests ?? 0} department budget(s).`,
      });
      await fetchControls();
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Unable to save Salary Hike %",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setIsSavingHike(false);
    }
  }

  function applyDefaultToAll() {
    const updated: Record<string, string> = {};
    for (const d of departments) updated[d] = defaultHike;
    setDeptHikes(updated);
  }

  async function handleShareWithPrincipal() {
    if (!activeCycle) return;
    setIsSharing(true);
    try {
      const res = await fetch(`/api/college/budget-cycles/${encodeURIComponent(activeCycle.id)}/office-share`, {
        method: "POST",
      });
      const d = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Unable to share with Principal / VP");
      toast({
        variant: "success",
        title: "Shared with Principal / VP",
        description: "Principal / VP has been notified and can now accept and submit budgets to Finance.",
      });
      onCycleUpdated();
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Unable to share with the Principal / VP.",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setIsSharing(false);
    }
  }

  const submittedCount = requests.filter((r) => r.status !== "PENDING_SUBMISSION").length;
  const isShared = activeCycle.officeShared === true;

  return (
    <div className="space-y-4">
      <Card className={isShared ? "border-green-200 bg-green-50" : "border-primary/20 bg-primary/10"}>
        <CardHeader className="pb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-base">College Office Review &amp; Principal Handover</CardTitle>
              {isShared ? (
                <Badge variant="outline" className="gap-1 border-green-200 bg-green-50 text-green-800">
                  <CheckCircle2 className="h-3 w-3" />
                  Shared with Principal / VP
                </Badge>
              ) : (
                <Badge variant="outline" className="border-amber-200 bg-amber-50 text-amber-800">
                  Awaiting Office Review Share
                </Badge>
              )}
            </div>
            <CardDescription className="text-xs">
              1) Set next-year Salary Hike % below · 2) Fill College Office Income &amp; Expenses above · 3) Review/edit Department &amp; Unit submissions · 4) Share with Principal / VP (only Principal / VP submits to Finance).
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => router.push("/college-office/budget/report")}
            >
              <FileText className="h-3.5 w-3.5 mr-1.5" />
              Consolidated Report &amp; Edit ({submittedCount}/{requests.length} submitted)
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => void handleShareWithPrincipal()}
              loading={isSharing}
            >
              <Send className="h-3.5 w-3.5 mr-1.5" />
              {isShared ? "Re-Notify Principal / VP" : "Share All with Principal / VP"}
            </Button>
          </div>
        </CardHeader>
        {isShared && activeCycle.officeSharedAt && (
          <CardContent className="pt-0 text-xs text-green-800">
            Last shared by {activeCycle.officeSharedByName || "College Office"} on {formatDate(activeCycle.officeSharedAt)}.
          </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader className="pb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Percent className="h-4 w-4 text-primary" />
              Next-Year Staff Salary Hike % (AY {academicYear})
            </CardTitle>
            <CardDescription className="text-xs">
              Sets the salary increment percentage automatically applied on top of department payroll salaries (HODs see the % read-only).
            </CardDescription>
          </div>
          <Button type="button" size="sm" onClick={() => void saveSalaryHikes()} loading={isSavingHike}>
            <Save className="h-3.5 w-3.5 mr-1.5" />
            Save &amp; Recalculate Salaries
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-muted/20 p-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Default Hike % (All Departments)</Label>
              <Input
                type="number"
                step="0.5"
                min={-50}
                max={200}
                value={defaultHike}
                onChange={(e) => setDefaultHike(e.target.value)}
                className="w-32 h-9 text-sm"
              />
            </div>
            <Button type="button" size="sm" variant="outline" onClick={applyDefaultToAll} disabled={departments.length === 0}>
              Apply {defaultHike || 0}% to All Departments
            </Button>
          </div>

          {departments.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {departments.map((dept) => (
                <div key={dept} className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
                  <span className="font-medium truncate">{dept}</span>
                  <div className="flex items-center gap-1 shrink-0">
                    <Input
                      type="number"
                      step="0.5"
                      min={-50}
                      max={200}
                      value={deptHikes[dept] ?? ""}
                      onChange={(e) => setDeptHikes((prev) => ({ ...prev, [dept]: e.target.value }))}
                      placeholder={defaultHike || "0"}
                      className="w-20 h-8 text-xs text-right"
                    />
                    <span className="text-xs text-muted-foreground">%</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
