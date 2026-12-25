"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { UserPlus, Eye, Trash2, Upload, Download, LogIn } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Avatar } from "@/components/shared/Avatar";
import { toast } from "@/hooks/useToast";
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

type StaffRow = Record<string, unknown> & SupportingStaffMember;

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

function designationLabel(designation: SupportingStaffDesignation): string {
  return (NON_TECHNICAL_STAFF_DESIGNATION_LABELS as Record<string, string>)[designation] ?? designation;
}

export default function CollegeOfficeNonTechnicalStaffPage() {
  const router = useRouter();
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  // Nothing is read until Load. `picked` = the dropdowns, `loaded` = what the table shows.
  const [picked, setPicked] = useState<Filters>(NO_FILTERS);
  const [loaded, setLoaded] = useState<Filters | null>(null);
  const visible = loaded ? staff.filter((s) => matches(s, loaded)) : [];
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

  const [deleteTarget, setDeleteTarget] = useState<StaffRow | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  async function load(filters: Filters) {
    setLoaded(filters);
    // Kept in the address, so Back from a profile brings the same list.
    const params = new URLSearchParams({ load: "1" });
    for (const key of FILTER_KEYS) if (filters[key] !== ALL) params.set(key, filters[key]);
    window.history.replaceState(window.history.state, "", `${PAGE_PATH}?${params.toString()}`);
    setIsLoading(true);
    try {
      const res = await fetch("/api/college/supporting-staff");
      const data = await res.json() as { staff: StaffRow[] };
      setStaff(data.staff ?? []);
    } catch {
      toast({ variant: "destructive", title: "Unable to load supporting staff" });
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
    window.history.replaceState(window.history.state, "", PAGE_PATH);
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      const res = await fetch(`/api/college/supporting-staff/${deleteTarget.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: `${supportingStaffDisplayName(deleteTarget)} removed` });
      setDeleteTarget(null);
      if (loaded) void load(loaded);
    } catch {
      toast({ variant: "destructive", title: "Unable to delete staff record" });
    } finally {
      setIsDeleting(false);
    }
  }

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
      header: "Role",
      render: (row) => (
        <div className="space-y-0.5">
          <p className="text-sm font-medium">
            {row.designation === "OTHER" && row.otherDesignationTitle ? row.otherDesignationTitle : designationLabel(row.designation)}
          </p>
          {row.employeeCategory && <p className="text-xs text-muted-foreground">{staffEmployeeCategoryLabel(row.employeeCategory)}</p>}
        </div>
      ),
    },
    {
      key: "staffGroup",
      header: "Staff Group",
      render: (s) => STAFF_GROUP_LABELS[staffGroupOf(s)],
    },
    {
      key: "department",
      header: "Department",
      hideOnMobile: true,
      render: (row) => <span className="text-sm text-muted-foreground">{row.department || "Centrally managed"}</span>,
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
              className="h-8 w-8 p-0 text-blue-600 hover:text-blue-700 hover:bg-blue-50"
              title="Create login account"
              onClick={(e) => { e.stopPropagation(); router.push(`/college-office/non-technical-staff/${row.id}/credentials`); }}
            >
              <LogIn className="h-4 w-4" /><span className="sr-only">Set Login</span>
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="h-8 w-8 p-0"
            title="View profile"
            onClick={(e) => { e.stopPropagation(); router.push(`/college-office/non-technical-staff/${row.id}`); }}
          >
            <Eye className="h-4 w-4" /><span className="sr-only">View</span>
          </Button>
          {/* Department staff are the HOD's to edit, delete and give logins to. */}
          {staffGroupOf(row) !== "DEPT" && (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-8 p-0 text-destructive hover:text-destructive hover:bg-destructive/10"
              title="Delete staff record"
              onClick={(e) => { e.stopPropagation(); setDeleteTarget(row); }}
            >
              <Trash2 className="h-4 w-4" /><span className="sr-only">Delete</span>
            </Button>
          )}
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
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => exportSupportingStaffCsv(visible, "supporting_staff")}
              disabled={visible.length === 0}
            >
              <Download className="h-4 w-4 mr-2" />Export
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
        <Button variant="ghost" onClick={reset}>Reset</Button>
      </div>

      {loaded ? (
        <DataTable
          data={visible}
          columns={columns}
          isLoading={isLoading}
          keyExtractor={(r) => r.id}
          searchPlaceholder="Search by name, email, employee ID..."
          searchKeys={["legalName", "nameAsPerPan", "email", "employeeId"] as (keyof StaffRow)[]}
          emptyTitle="No supporting staff match these filters"
          emptyDescription="Change the filters and select Load."
        />
      ) : (
        <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">Choose the filters and select Load to see supporting staff.</p>
      )}

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}
        title="Delete staff record?"
        description={`This will permanently remove ${supportingStaffDisplayName(deleteTarget) || "this staff member"} (${deleteTarget?.employeeId ?? ""}). This cannot be undone.`}
        confirmLabel="Delete"
        variant="destructive"
        onConfirm={() => void handleDelete()}
        loading={isDeleting}
      />
    </div>
  );
}
