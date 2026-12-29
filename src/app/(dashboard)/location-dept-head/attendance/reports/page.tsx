"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import Link from "next/link";
import { ArrowLeft, FileBarChart, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DataTable } from "@/components/shared/DataTable";
import { toast } from "@/hooks/useToast";
import { istDateKey } from "@/lib/attendance/istTime";
import type { LocationDepartment, LocationShift } from "@/types/locationStaff";
import { FACT_GRID_COLS_5 } from "@/components/shared/factGrid";
import { useAppliedFilters } from "@/hooks/useAppliedFilters";
import { LoadButton } from "@/components/shared/LoadButton";

interface MergedRow extends Record<string, unknown> {
  staffId: string;
  staffName: string;
  role: string;
  departmentName: string;
  shiftName: string;
  present: number;
  absent: number;
  halfDay: number;
  onLeave: number;
  leaveType: string;
  marked: number;
  attendancePercent: number;
  leaveBalance: number;
  leaveTaken: number;
}

function firstOfMonth(): string {
  const today = istDateKey();
  const [y, m] = today.split("-");
  return `${y}-${m}-01`;
}

export default function DeptHeadReportsPage() {
  const [from, setFrom] = useState(firstOfMonth);
  const [to, setTo] = useState(istDateKey);
  const [departments, setDepartments] = useState<LocationDepartment[]>([]);
  const [shifts, setShifts] = useState<LocationShift[]>([]);
  const [selectedDeptId, setSelectedDeptId] = useState("ALL");
  const [selectedShiftId, setSelectedShiftId] = useState("ALL");
  const [rows, setRows] = useState<MergedRow[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingData, setIsLoadingData] = useState(true);

  useEffect(() => {
    fetch(`/api/location/departments`)
      .then((r) => (r.ok ? r.json() : Promise.resolve({ departments: [] })))
      .then((d) => setDepartments(d.departments ?? []))
      .catch(() => {});
    fetch(`/api/location/shifts`)
      .then((r) => (r.ok ? r.json() : Promise.resolve({ shifts: [] })))
      .then((d) => setShifts(d.shifts ?? []))
      .catch(() => {});
  }, []);

  const { applied, dirty, load } = useAppliedFilters({ from, to, selectedDeptId, selectedShiftId });

  const loadReport = useCallback(async () => {
    const { from, to, selectedDeptId, selectedShiftId } = applied;
    setIsLoadingData(true);
    try {
      const params = new URLSearchParams({ from, to });
      if (selectedDeptId !== "ALL") params.set("departmentId", selectedDeptId);
      if (selectedShiftId !== "ALL") params.set("shiftId", selectedShiftId);

      // Fetch attendance report
      const attRes = await fetch(`/api/location/staff-attendance/report?${params.toString()}`);
      let attRows: MergedRow[] = [];
      if (attRes.ok) {
        const d = await attRes.json() as { rows: MergedRow[] };
        attRows = d.rows ?? [];
      }

      // Fetch leave data
      const leaveRes = await fetch(`/api/location/leave?${params.toString()}`);
      let leaveData: { leaveRequests: Array<{ staffId: string; staffName: string; leaveType: string; startDate: string; endDate: string }> } = { leaveRequests: [] };
      if (leaveRes.ok) {
        leaveData = await leaveRes.json();
      }

      // Fetch staff list for leave balance
      const staffRes = await fetch(`/api/location/staff?${params.toString()}`);
      let staffList: Array<{ id: string; name: string; leaveBalance?: number; leaveTaken?: number }> = [];
      if (staffRes.ok) {
        const s = await staffRes.json() as { staff: Array<{ id: string; name: string; leaveBalance?: number; leaveTaken?: number }> };
        staffList = s.staff ?? [];
      }

      // Merge leave data into rows
      const leaveByStaff = new Map<string, { leaveTaken: number; leaveType: string }>();
      for (const lr of leaveData.leaveRequests) {
        const existing = leaveByStaff.get(lr.staffId) ?? { leaveTaken: 0, leaveType: "" };
        existing.leaveTaken += 1;
        existing.leaveType = lr.leaveType;
        leaveByStaff.set(lr.staffId, existing);
      }

      const merged = attRows.map((row) => {
        const staffLeave = leaveByStaff.get(row.staffId);
        const staffInfo = staffList.find((s) => s.id === row.staffId);
        return {
          ...row,
          leaveTaken: staffLeave?.leaveTaken ?? 0,
          leaveType: staffLeave?.leaveType ?? "CL",
          leaveBalance: staffInfo?.leaveBalance ?? 0,
        };
      });

      // Add staff with no attendance records but with leave
      for (const lr of leaveData.leaveRequests) {
        if (!merged.find((r) => r.staffId === lr.staffId)) {
          const staffInfo = staffList.find((s) => s.id === lr.staffId);
          merged.push({
            staffId: lr.staffId,
            staffName: lr.staffName ?? staffInfo?.name ?? lr.staffId,
            role: "-",
            departmentName: "",
            shiftName: "-",
            present: 0,
            absent: 0,
            halfDay: 0,
            onLeave: 0,
            leaveType: lr.leaveType,
            marked: 0,
            attendancePercent: 0,
            leaveTaken: 1,
            leaveBalance: staffInfo?.leaveBalance ?? 0,
          });
        }
      }

      setRows(merged);
    } catch {
      toast({ variant: "destructive", title: "Unable to load report" });
    } finally {
      setIsLoading(false);
      setIsLoadingData(false);
    }
  }, [applied]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const summary = useMemo(() => {
    if (rows.length === 0) return { totalStaff: 0, avgPercent: 0, totalPresent: 0, totalLeave: 0, totalAbsent: 0 };
    return {
      totalStaff: rows.length,
      avgPercent: Math.round(rows.reduce((acc, r) => acc + r.attendancePercent, 0) / rows.length),
      totalPresent: rows.reduce((acc, r) => acc + r.present, 0),
      totalLeave: rows.reduce((acc, r) => acc + (r.leaveTaken ?? 0), 0),
      totalAbsent: rows.reduce((acc, r) => acc + r.absent, 0),
    };
  }, [rows]);

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-24 md:pb-12 animate-in fade-in duration-300">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-card/90 backdrop-blur-sm p-5 sm:p-6 rounded-3xl border border-border/60 shadow-xs">
        <div className="flex items-center gap-3.5">
          <Button asChild variant="ghost" size="icon" className="h-10 w-10 rounded-full hover:bg-muted/80 shrink-0">
            <Link aria-label="Back" href="/location-dept-head/attendance"><ArrowLeft className="h-5 w-5 text-foreground" /></Link>
          </Button>
          <div>
            <Badge variant="outline" className="bg-primary/10 text-primary border-primary/20 text-[11px] font-semibold px-2.5 py-0.5 rounded-full">Merged Reports</Badge>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
              <FileBarChart className="h-6 w-6" /> Attendance, Leave & Pay Report
            </h1>
          </div>
        </div>
        <LoadButton dirty={dirty} onClick={load} loading={isLoading} />
      </div>

      {/* Filters */}
      <div className="space-y-3 bg-card/80 backdrop-blur-sm p-4 rounded-3xl border border-border/60 shadow-xs">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end">
          <div className="space-y-1">
            <Label className="text-[11px] text-muted-foreground">From</Label>
            <Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="h-10 text-xs rounded-full" />
          </div>
          <div className="space-y-1">
            <Label className="text-[11px] text-muted-foreground">To</Label>
            <Input type="date" value={to} min={from} max={istDateKey()} onChange={(e) => setTo(e.target.value)} className="h-10 text-xs rounded-full" />
          </div>
          <div className="space-y-1">
            <Label className="text-[11px] text-muted-foreground">Department</Label>
            <Select value={selectedDeptId} onValueChange={setSelectedDeptId}>
              <SelectTrigger className="h-10 text-xs rounded-full"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="ALL">All Departments</SelectItem>{departments.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-[11px] text-muted-foreground">Shift</Label>
            <Select value={selectedShiftId} onValueChange={setSelectedShiftId}>
              <SelectTrigger className="h-10 text-xs rounded-full"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="ALL">All Shifts</SelectItem>{shifts.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </div>
      </div>

      {/* Summary */}
      <div className="@container">
        <div className={`grid gap-3 ${FACT_GRID_COLS_5}`}>
          <div className="bg-card p-4 rounded-2xl border border-border/60 shadow-xs">
            <span className="text-[11px] text-muted-foreground">Staff</span>
            <p className="text-2xl font-bold">{summary.totalStaff}</p>
          </div>
          <div className="bg-emerald-500/10 p-4 rounded-2xl border border-emerald-500/20">
            <span className="text-[11px] text-emerald-700">Present</span>
            <p className="text-2xl font-bold text-emerald-600">{summary.totalPresent}</p>
          </div>
          <div className="bg-red-500/10 p-4 rounded-2xl border border-red-500/20">
            <span className="text-[11px] text-red-700">Absent</span>
            <p className="text-2xl font-bold text-red-600">{summary.totalAbsent}</p>
          </div>
          <div className="bg-purple-500/10 p-4 rounded-2xl border border-purple-500/20">
            <span className="text-[11px] text-purple-700">Leave Taken</span>
            <p className="text-2xl font-bold text-purple-600">{summary.totalLeave}</p>
          </div>
          <div className="bg-amber-500/10 p-4 rounded-2xl border border-amber-500/20">
            <span className="text-[11px] text-amber-700">Avg Attendance</span>
            <p className="text-2xl font-bold text-amber-600">{summary.avgPercent}%</p>
          </div>
        </div>
      </div>

      {isLoadingData ? (
        <div className="flex items-center justify-center p-8"><Loader2 className="h-6 w-6 animate-spin text-primary" /> Loading merged report...</div>
      ) : (
        <div className="rounded-3xl border border-border/60 shadow-xs overflow-hidden bg-card p-4 sm:p-6">
          <DataTable<MergedRow>
            data={rows}
            isLoading={isLoading}
            keyExtractor={(r) => r.staffId}
            searchPlaceholder="Search by staff name..."
            searchKeys={["staffName", "role", "departmentName"]}
            csvFilename={`merged-report_${applied.from}_to_${applied.to}`}
            emptyTitle="No data for this range"
            paginate
            defaultPageSize={10}
            columns={[
              { key: "staffName", header: "Staff Member" },
              { key: "departmentName", header: "Department" },
              { key: "role", header: "Role" },
              { key: "shiftName", header: "Shift" },
              { key: "present", header: "Present" },
              { key: "absent", header: "Absent" },
              { key: "leaveTaken", header: "Leave", render: (r) => `${r.leaveTaken ?? 0} ${(r as { leaveType?: string }).leaveType ?? "CL"}` },
              { key: "leaveBalance", header: "Leave Bal", render: (r) => r.leaveBalance ?? 0 },
              { key: "attendancePercent", header: "%", render: (r) => `${r.attendancePercent}%` },
            ]}
          />
        </div>
      )}
    </div>
  );
}
