"use client";

import { PermanentDeletionCard } from "@/components/deletion/PermanentDeletionCard";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { UserPlus, Eye, Upload, Download, LogIn, Pencil, ListOrdered, ArrowUp, ArrowDown, ArrowRightLeft, KeyRound } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { ResetStaffPasswordDialog } from "@/components/supportingStaff/ResetStaffPasswordDialog";
import { ArrangeHandle } from "@/components/faculty/ArrangeHandle";
import { moveToPosition } from "@/lib/faculty/arrangeMove";
import { useReadOnlyAccess } from "@/hooks/useReadOnlyAccess";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Avatar } from "@/components/shared/Avatar";
import { toast } from "@/hooks/useToast";
import { toDate } from "@/lib/utils";
import { staffGroupOf } from "@/lib/supportingStaff/staffGroup";
import { supportingStaffDisplayName } from "@/lib/supportingStaff/supportingStaffDisplayName";
import { staffEmployeeCategoryLabel } from "@/lib/supportingStaff/employeeCategory";
import { exportSupportingStaffCsv } from "@/lib/supportingStaff/exportCsv";
import { allOfficeUnits } from "@/lib/attendance/officeUnits";
import { fetchDepartments } from "@/lib/client/departmentsFetch";
import {
  NON_TECHNICAL_STAFF_DESIGNATION_LABELS,
  STAFF_CATEGORY_LABELS,
  STAFF_GROUP_LABELS,
  FACULTY_STATUS_LABELS,
} from "@/types";
import type {
  SupportingStaffMember, SupportingStaffDesignation,
  FacultyStatus,
} from "@/types";

type StaffRow = Record<string, unknown> & SupportingStaffMember & { orderRank?: number };

const STATUS_VARIANTS: Record<FacultyStatus, "default" | "secondary" | "outline" | "destructive"> = {
  INTERVIEW_DONE: "outline",
  ACTIVE: "default",
  ON_LEAVE: "outline",
  RESIGNED: "secondary",
  RETIRED: "secondary",
  INACTIVE: "secondary",
  RETAINERSHIP: "default",
};

const ALL = "__all__"; // Radix Select rejects "" as a value
const PAGE_PATH = "/college-office/non-technical-staff";

interface Filters { group: string; department: string; category: string; status: string }
const NO_FILTERS: Filters = { group: ALL, department: ALL, category: ALL, status: ALL };
const FILTER_KEYS = Object.keys(NO_FILTERS) as (keyof Filters)[];

function matches(s: StaffRow, f: Filters): boolean {
  return (f.group === ALL || staffGroupOf(s) === f.group)
    && (f.department === ALL || s.department === f.department)
    && (f.category === ALL || s.staffCategory === f.category)
    && (f.status === ALL || s.status === f.status);
}

function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="h-9 w-auto min-w-[160px] max-w-[260px] rounded-full text-sm" aria-label={label}><SelectValue /></SelectTrigger>
      <SelectContent className="max-h-[320px]">
        <SelectItem value={ALL}>All {label === "Status" ? "Statuses" : label === "Category" ? "Categories" : `${label}s`}</SelectItem>
        {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

// Inside each department: the arranged order (Arrange Order) first; otherwise, as on the Faculty list, most senior
// (earliest Date of Joining) first, no date last.
const departmentOf = (s: StaffRow) => s.department || "Centrally managed";
const rankOf = (s: StaffRow) => s.orderRank ?? Number.MAX_SAFE_INTEGER;

function joinedAt(s: StaffRow): number {
  return toDate(s.joiningDate as Parameters<typeof toDate>[0])?.getTime() ?? Number.MAX_SAFE_INTEGER;
}

function designationLabel(designation: SupportingStaffDesignation): string {
  return (NON_TECHNICAL_STAFF_DESIGNATION_LABELS as Record<string, string>)[designation] ?? designation;
}

export default function CollegeOfficeNonTechnicalStaffPage() {
  const router = useRouter();
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [resetting, setResetting] = useState<StaffRow[] | null>(null);
  // Ticked for a bulk password reset.
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // Nothing is read until Load. `picked` = the dropdowns, `loaded` = what the table shows.
  const [picked, setPicked] = useState<Filters>(NO_FILTERS);
  const [loaded, setLoaded] = useState<Filters | null>(null);
  const visible = loaded ? staff.filter((s) => matches(s, loaded)).sort((a, b) => rankOf(a) - rankOf(b) || joinedAt(a) - joinedAt(b)) : [];
  const pick = (key: keyof Filters) => (value: string) => setPicked((f) => ({ ...f, [key]: value }));

  // Departments and office units (a person's unit is stored as their department).
  const { data: departmentNames = [] } = useQuery({
    queryKey: ["office-supporting-staff-departments"],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const [d, u] = await Promise.all([
        fetchDepartments().then((r) => (r.ok ? r.json() : {})) as Promise<{ departments?: { name: string }[] }>,
        fetch("/api/college/settings/office-units").then((r) => (r.ok ? r.json() : {})) as Promise<{ units?: string[] }>,
      ]);
      return [...allOfficeUnits(u.units ?? []), ...(d.departments ?? []).map((x) => x.name).sort()];
    },
  });

  async function load(filters: Filters) {
    setSelected(new Set());
    setLoaded(filters);
    // Kept in the address, so Back from a profile brings the same list.
    const params = new URLSearchParams({ load: "1" });
    for (const key of FILTER_KEYS) if (filters[key] !== ALL) params.set(key, filters[key]);
    window.history.replaceState(window.history.state, "", `${PAGE_PATH}?${params.toString()}`);
    setIsLoading(true);
    try {
      const res = await fetch("/api/college/supporting-staff");
      if (!res.ok) throw new Error();
      const data = await res.json() as { staff: StaffRow[] };
      setStaff(data.staff ?? []);
    } catch {
      toast({ variant: "destructive", title: "Unable to load supporting staff." });
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.get("load")) return;
    const fromUrl = Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) ?? ALL])) as unknown as Filters;
    setPicked(fromUrl);
    void load(fromUrl);
  }, []);

  function reset() {
    setPicked(NO_FILTERS);
    setLoaded(null);
    setStaff([]);
    setSelected(new Set());
    window.history.replaceState(window.history.state, "", PAGE_PATH);
  }

  // Arrange Order (as on the Faculty Register): drag a row, or use the arrows, inside its department; each move saves
  // that department's order. It needs the whole department on screen, so only the Department filter may be set.
  const readOnlyAccess = useReadOnlyAccess();
  const [arranging, setArranging] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [confirmResetOrder, setConfirmResetOrder] = useState(false);
  const canArrange = !readOnlyAccess && !!loaded && loaded.group === ALL && loaded.category === ALL && loaded.status === ALL;
  const isArranging = arranging && canArrange;
  const idsOf = (department: string) => visible.filter((s) => departmentOf(s) === department).map((s) => s.id);

  function toggleArrange() {
    if (isArranging) { setArranging(false); return; }
    if (!canArrange) {
      toast({ title: "Load the full list first", description: "Set Staff Group, Category and Status to All, select Load, then arrange the order." });
      return;
    }
    setArranging(true);
  }

  async function saveOrder(department: string, order: string[]) {
    // Shown at once; the save follows, and a failed save reloads the saved order.
    setStaff((prev) => prev.map((s) => (departmentOf(s) === department
      ? { ...s, orderRank: order.length ? order.indexOf(s.id) : undefined }
      : s)));
    try {
      const res = await fetch("/api/college/supporting-staff-order", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ department, order }),
      });
      const json = await res.json().catch(() => ({})) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to save the order");
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to save the order" });
      if (loaded) void load(loaded);
    }
  }

  function move(fromId: string, toId: string) {
    const from = staff.find((s) => s.id === fromId), to = staff.find((s) => s.id === toId);
    if (!from || !to || departmentOf(from) !== departmentOf(to)) return;
    const ids = idsOf(departmentOf(from));
    const order = moveToPosition(ids, fromId, toId);
    if (order !== ids) void saveOrder(departmentOf(from), order);
  }

  function drop() {
    const from = dragId, to = overId;
    setDragId(null);
    setOverId(null);
    if (from && to) move(from, to);
  }

  const arrangedDepartments = [...new Set(visible.filter((s) => s.orderRank !== undefined).map(departmentOf))];

  const arrangeColumn: Column<StaffRow> = {
    key: "arrange",
    header: "",
    excludeFromCsv: true,
    className: "w-24 !px-2",
    render: (row) => {
      const ids = idsOf(departmentOf(row));
      const i = ids.indexOf(row.id);
      const name = supportingStaffDisplayName(row);
      return (
        <div className="flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
          <ArrangeHandle
            id={row.id}
            name={name}
            dragging={dragId === row.id}
            over={dragId !== null && overId === row.id && dragId !== row.id}
            onStart={setDragId}
            onOver={setOverId}
            onDrop={drop}
            onCancel={() => { setDragId(null); setOverId(null); }}
          />
          {([-1, 1] as const).map((dir) => {
            const Icon = dir === -1 ? ArrowUp : ArrowDown;
            const neighbour = ids[i + dir];
            return (
              <button
                key={dir}
                type="button"
                disabled={!neighbour}
                aria-label={`Move ${name} one step ${dir === -1 ? "up" : "down"}`}
                className="rounded p-1.5 text-muted-foreground hover:bg-muted disabled:opacity-30 disabled:hover:bg-transparent"
                onClick={() => move(row.id, neighbour)}
              >
                <Icon className="h-4 w-4" />
              </button>
            );
          })}
        </div>
      );
    },
  };

  // Same rule as the key icon: a College / Admin group member who has a login.
  const canReset = (s: StaffRow) => !readOnlyAccess && staffGroupOf(s) !== "DEPT" && !!(s.userUid as string);
  const resettable = visible.filter(canReset);
  const chosen = resettable.filter((s) => selected.has(s.id));

  function tick(id: string, on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id); else next.delete(id);
      return next;
    });
  }

  const selectColumn: Column<StaffRow> = {
    key: "select",
    header: (
      <Checkbox
        aria-label={`Select all ${resettable.length} listed staff who have a login`}
        title="Select all listed"
        disabled={resettable.length === 0}
        checked={resettable.length > 0 && chosen.length === resettable.length ? true : chosen.length > 0 ? "indeterminate" : false}
        onCheckedChange={(v) => setSelected(new Set(v === true ? resettable.map((s) => s.id) : []))}
      />
    ),
    excludeFromCsv: true,
    className: "w-10",
    render: (row) => canReset(row) && (
      <Checkbox
        aria-label={`Select ${supportingStaffDisplayName(row)}`}
        checked={selected.has(row.id)}
        onCheckedChange={(v) => tick(row.id, v === true)}
      />
    ),
  };

  const columns: Column<StaffRow>[] = [
    {
      key: "name",
      header: "Staff Member",
      render: (row) => (
        <div className="flex items-start gap-3 min-w-0">
          <Avatar name={supportingStaffDisplayName(row) || "?"} photoUrl={row.profilePhotoUrl} size="sm" className="mt-0.5" />
          <div className="space-y-0.5 min-w-0">
            <p className="font-medium leading-tight">{supportingStaffDisplayName(row)}</p>
            {row.collegeEmail && <p className="text-xs text-muted-foreground">{row.collegeEmail}</p>}
            <p className="text-xs text-muted-foreground">ID: {row.employeeId}</p>
          </div>
        </div>
      ),
    },
    {
      key: "designation",
      header: "Designation",
      render: (row) => (
        <p className="text-sm">
          {row.designation === "OTHER" && row.otherDesignationTitle ? row.otherDesignationTitle : designationLabel(row.designation)}
        </p>
      ),
    },
    {
      key: "department",
      header: "Department",
      hideOnMobile: true,
      render: (row) => <span className="text-sm text-muted-foreground">{row.department || "Centrally managed"}</span>,
    },
    {
      key: "employeeCategory",
      header: "Employee Category",
      hideOnMobile: true,
      render: (row) => <span className="text-sm text-muted-foreground">{row.employeeCategory ? staffEmployeeCategoryLabel(row.employeeCategory) : "-"}</span>,
    },
    {
      key: "staffGroup",
      header: "Staff Group",
      render: (s) => STAFF_GROUP_LABELS[staffGroupOf(s)],
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <Badge variant={STATUS_VARIANTS[row.status] ?? "secondary"}>
          {FACULTY_STATUS_LABELS[row.status] ?? row.status}
        </Badge>
      ),
    },
    {
      key: "actions",
      header: "",
      render: (row) => (
        <div className="flex items-center gap-1">
          {staffGroupOf(row) !== "DEPT" && !(row.userUid as string) && (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-8 p-0 text-primary hover:text-primary hover:bg-primary/10"
              title="Create Login"
              onClick={(e) => { e.stopPropagation(); router.push(`/college-office/non-technical-staff/${row.id}/credentials`); }}
            >
              <LogIn className="h-4 w-4" /><span className="sr-only">Create Login</span>
            </Button>
          )}
          {canReset(row) && (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-8 p-0"
              title="Reset Password"
              onClick={(e) => { e.stopPropagation(); setResetting([row]); }}
            >
              <KeyRound className="h-4 w-4" /><span className="sr-only">Reset Password</span>
            </Button>
          )}
          {!readOnlyAccess && staffGroupOf(row) !== "DEPT" && (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-8 p-0"
              title="Edit"
              onClick={(e) => { e.stopPropagation(); router.push(`/college-office/non-technical-staff/${row.id}/edit`); }}
            >
              <Pencil className="h-4 w-4" /><span className="sr-only">Edit</span>
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="h-8 w-8 p-0"
            title="View Profile"
            onClick={(e) => { e.stopPropagation(); router.push(`/college-office/non-technical-staff/${row.id}`); }}
          >
            <Eye className="h-4 w-4" /><span className="sr-only">View</span>
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Supporting Staff"
        description="Supporting staff records of your college."
        actions={
          <div className="flex flex-wrap gap-2">
            {isArranging && arrangedDepartments.length > 0 && (
              <Button variant="ghost" onClick={() => setConfirmResetOrder(true)}>Reset to Default Order</Button>
            )}
            {!readOnlyAccess && (
              <Button variant={isArranging ? "default" : "outline"} onClick={toggleArrange}>
                <ListOrdered className="h-4 w-4 mr-2" />{isArranging ? "Done Arranging" : "Arrange Order"}
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() => exportSupportingStaffCsv(visible, "supporting_staff")}
              disabled={visible.length === 0}
            >
              <Download className="h-4 w-4 mr-2" />Export
            </Button>
            <Button variant="outline" onClick={() => router.push("/college-office/non-technical-staff/transfer")}>
              <ArrowRightLeft className="h-4 w-4 mr-2" />Transfer Staff
            </Button>
            <Button variant="outline" onClick={() => router.push("/college-office/non-technical-staff/import")}>
              <Upload className="h-4 w-4 mr-2" />Import
            </Button>
            <Button onClick={() => router.push("/college-office/non-technical-staff/new")}>
              <UserPlus className="h-4 w-4 mr-2" />Add Staff
            </Button>
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <FilterSelect label="Staff Group" value={picked.group} onChange={pick("group")} options={Object.entries(STAFF_GROUP_LABELS).map(([value, label]) => ({ value, label }))} />
        <FilterSelect label="Department" value={picked.department} onChange={pick("department")} options={departmentNames.map((v) => ({ value: v, label: v }))} />
        <FilterSelect label="Category" value={picked.category} onChange={pick("category")} options={Object.entries(STAFF_CATEGORY_LABELS).map(([value, label]) => ({ value, label }))} />
        <FilterSelect label="Status" value={picked.status} onChange={pick("status")} options={Object.entries(FACULTY_STATUS_LABELS).filter(([v]) => v !== "INTERVIEW_DONE").map(([value, label]) => ({ value, label }))} />
        <Button onClick={() => void load(picked)} loading={isLoading}>Load</Button>
        {(loaded || FILTER_KEYS.some((k) => picked[k] !== ALL)) && <Button variant="ghost" onClick={reset}>Reset</Button>}
      </div>

      {chosen.length > 0 && !isArranging && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
          <p className="mr-auto text-sm font-medium">{chosen.length} selected</p>
          <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>Clear</Button>
          <Button size="sm" onClick={() => setResetting(chosen)}>
            <KeyRound className="h-4 w-4 mr-2" />Reset Password
          </Button>
        </div>
      )}

      {loaded ? (
        <div className={isArranging ? "[&_tr:has([data-over=true])]:bg-primary/10 [&_tr:has([data-dragging=true])]:opacity-40" : undefined}>
        <DataTable
          data={visible}
          columns={isArranging ? [arrangeColumn, ...columns] : readOnlyAccess ? columns : [selectColumn, ...columns]}
          isLoading={isLoading}
          keyExtractor={(r) => r.id}
          paginate={false}
          groupBy={departmentOf}
          searchPlaceholder="Search by name, email, employee ID..."
          searchKeys={["legalName", "nameAsPerPan", "email", "employeeId"] as (keyof StaffRow)[]}
          emptyTitle="No supporting staff match these filters"
          emptyDescription="Change the filters and select Load."
        />
        </div>
      ) : (
        <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">Choose the filters and select Load to see supporting staff.</p>
      )}

      <ConfirmDialog
        open={confirmResetOrder}
        onOpenChange={setConfirmResetOrder}
        title="Reset to Default Order?"
        description={`The arranged order of ${arrangedDepartments.length} department${arrangedDepartments.length === 1 ? "" : "s"} or unit${arrangedDepartments.length === 1 ? "" : "s"} will be removed. Staff are then listed by Date of Joining.`}
        confirmLabel="Reset Order"
        variant="destructive"
        onConfirm={() => { setConfirmResetOrder(false); for (const d of arrangedDepartments) void saveOrder(d, []); }}
      />

      {resetting && (
        <ResetStaffPasswordDialog
          staff={resetting.map((s) => ({ id: s.id, name: supportingStaffDisplayName(s) }))}
          onClose={() => setResetting(null)}
          // Only the failed ones stay ticked; a single-row reset leaves the ticks alone.
          onDone={resetting.length > 1 ? (failed) => setSelected(new Set(failed)) : undefined}
        />
      )}

      <PermanentDeletionCard
        kind="staff"
        onChanged={() => { if (loaded) void load(loaded); }}
      />
    </div>
  );
}
