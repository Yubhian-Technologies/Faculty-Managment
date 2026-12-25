"use client";

import { useEffect, useState } from "react";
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
import {
  NON_TECHNICAL_STAFF_DESIGNATION_LABELS,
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

function designationLabel(designation: SupportingStaffDesignation): string {
  return (NON_TECHNICAL_STAFF_DESIGNATION_LABELS as Record<string, string>)[designation] ?? designation;
}

export default function CollegeOfficeNonTechnicalStaffPage() {
  const router = useRouter();
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [group, setGroup] = useState(ALL);
  const visible = group === ALL ? staff : staff.filter((s) => staffGroupOf(s) === group);

  const [deleteTarget, setDeleteTarget] = useState<StaffRow | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  async function load() {
    setIsLoading(true);
    try {
      const res = await fetch("/api/college/supporting-staff");
      const data = await res.json() as { staff: StaffRow[] };
      setStaff(data.staff ?? []);
    } catch {
      toast({ variant: "destructive", title: "Unable to load non-technical staff" });
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  async function handleDelete() {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      const res = await fetch(`/api/college/supporting-staff/${deleteTarget.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: `${supportingStaffDisplayName(deleteTarget)} removed` });
      setDeleteTarget(null);
      void load();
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
          {!(row.userUid as string) && (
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
          <Button
            variant="ghost"
            size="sm"
            className="h-8 w-8 p-0 text-destructive hover:text-destructive hover:bg-destructive/10"
            title="Delete staff record"
            onClick={(e) => { e.stopPropagation(); setDeleteTarget(row); }}
          >
            <Trash2 className="h-4 w-4" /><span className="sr-only">Delete</span>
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
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => exportSupportingStaffCsv(visible, "non_technical_staff")}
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

      <Select value={group} onValueChange={setGroup}>
        <SelectTrigger className="h-9 w-auto min-w-[160px] rounded-full text-sm" aria-label="Staff Group"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All Staff Groups</SelectItem>
          {/* The College Office is not given Department staff (roleCategory.ts). */}
          {(["COLLEGE", "ADMIN"] as const).map((g) => <SelectItem key={g} value={g}>{STAFF_GROUP_LABELS[g]}</SelectItem>)}
        </SelectContent>
      </Select>

      <DataTable
        data={visible}
        columns={columns}
        isLoading={isLoading}
        keyExtractor={(r) => r.id}
        searchPlaceholder="Search by name, email, employee ID..."
        searchKeys={["legalName", "nameAsPerPan", "email", "employeeId"] as (keyof StaffRow)[]}
        emptyTitle="No non-technical staff records yet"
        emptyDescription="Add Supporting staff to build your college's records"
        emptyAction={<Button onClick={() => router.push("/college-office/non-technical-staff/new")}><UserPlus className="h-4 w-4 mr-2" />Add Staff</Button>}
      />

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
