"use client";

import { useEffect, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { UserPlus, Eye, Trash2, Upload, Download, LogIn, UsersRound } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Avatar } from "@/components/shared/Avatar";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { EmptyState } from "@/components/shared/EmptyState";
import { Card, CardContent } from "@/components/ui/card";
import { toast } from "@/hooks/useToast";
import { useCollegeType } from "@/hooks/useCollegeType";
import { hasSupportingStaffSplit } from "@/lib/designations/config";
import { supportingStaffDisplayName } from "@/lib/supportingStaff/supportingStaffDisplayName";
import { staffEmployeeCategoryLabel } from "@/lib/supportingStaff/employeeCategory";
import { exportSupportingStaffCsv } from "@/lib/supportingStaff/exportCsv";
import {
  NON_TECHNICAL_STAFF_DESIGNATION_LABELS,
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
  RETAINERSHIP: "default",
};

function designationLabel(designation: SupportingStaffDesignation): string {
  return (NON_TECHNICAL_STAFF_DESIGNATION_LABELS as Record<string, string>)[designation] ?? designation;
}

export default function HODSupportingStaffPage() {
  const router = useRouter();
  const pathname = usePathname();
  const { collegeType, loading: collegeTypeLoading } = useCollegeType();
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [deleteTarget, setDeleteTarget] = useState<StaffRow | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  async function load() {
    setIsLoading(true);
    try {
      // Not scope=own: the importer accepts any department this HOD may edit
      // (their own, their sub-departments, and the branches those manage - see
      // canHodEditDepartment in supporting-staff/import), so restricting the
      // list to the HOD's own department alone meant staff they had just
      // imported into a managed branch were accepted and then invisible here,
      // reading as "the import didn't work". The list now covers the same
      // scope the importer allows, which is also what the HOD can already edit.
      const res = await fetch("/api/college/supporting-staff");
      const data = await res.json() as { staff: StaffRow[] };
      setStaff(data.staff ?? []);
    } catch {
      toast({ variant: "destructive", title: "Unable to load Supporting Staff" });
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
              onClick={(e) => { e.stopPropagation(); router.push(`/hod/supporting-staff/${row.id}/credentials`); }}
            >
              <LogIn className="h-4 w-4" /><span className="sr-only">Set Login</span>
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="h-8 w-8 p-0"
            title="View profile"
            onClick={(e) => { e.stopPropagation(); router.push(`/hod/supporting-staff/${row.id}`); }}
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

  const isCentrallyManaged = !collegeTypeLoading && !hasSupportingStaffSplit(collegeType);

  if (isCentrallyManaged) {
    return (
      <div className="space-y-6">
        <PageHeader title="Supporting Staff" description="Managed centrally by the Principal for your college." />
        <Card>
          <CardContent className="py-16">
            <EmptyState
              title="Managed by Principal"
              description="Supporting Staff for your college type is managed centrally by Principal, not per-department."
              icon={<UsersRound className="h-8 w-8" />}
            />
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Staff Profiles"
        description="Manage the teaching and supporting staff records of your department."
        actions={
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => exportSupportingStaffCsv(staff, "supporting_staff")}
              disabled={staff.length === 0}
            >
              <Download className="h-4 w-4 mr-2" />Export
            </Button>
            <Button variant="outline" onClick={() => router.push("/hod/supporting-staff/import")}>
              <Upload className="h-4 w-4 mr-2" />Import
            </Button>
            <Button onClick={() => router.push("/hod/supporting-staff/new")}>
              <UserPlus className="h-4 w-4 mr-2" />Add Staff
            </Button>
          </div>
        }
      />

      <SegmentedTabs
        value={pathname?.startsWith("/hod/supporting-staff") ? "supporting" : "faculty"}
        options={[
          { key: "faculty", label: "Teaching Staff", href: "/hod/faculty" },
          { key: "supporting", label: "Supporting Staff", href: "/hod/supporting-staff" },
        ]}
      />

      <DataTable
        paginate
        data={staff}
        columns={columns}
        isLoading={isLoading}
        keyExtractor={(r) => r.id}
        onRowClick={(row) => router.push(`/hod/supporting-staff/${row.id}`)}
        searchPlaceholder="Search by name, email, employee ID..."
        searchKeys={["legalName", "nameAsPerPan", "email", "employeeId"] as (keyof StaffRow)[]}
        emptyTitle="No Supporting Staff Records"
        emptyDescription="Add supporting staff members to maintain your department's staff records."
        emptyAction={<Button onClick={() => router.push("/hod/supporting-staff/new")}><UserPlus className="h-4 w-4 mr-2" />Add Staff</Button>}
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
