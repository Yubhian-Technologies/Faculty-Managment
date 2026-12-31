"use client";

import { useApiQuery } from "@/hooks/useApiQuery";
import { PermanentDeletionCard } from "@/components/deletion/PermanentDeletionCard";
import { useEffect } from "react";
import { useRouter, usePathname } from "next/navigation";
import { UserPlus, Eye, Upload, Download, LogIn, UsersRound, ArrowRightLeft } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar } from "@/components/shared/Avatar";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { EmptyState } from "@/components/shared/EmptyState";
import { Card, CardContent } from "@/components/ui/card";
import { toast } from "@/hooks/useToast";
import { useReadOnlyAccess } from "@/hooks/useReadOnlyAccess";
import { useStaffPasswordReset } from "@/components/supportingStaff/useStaffPasswordReset";
import { canRoleResetStaffPassword } from "@/lib/supportingStaff/roleCategory";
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
  INACTIVE: "secondary",
  RETAINERSHIP: "default",
};

function designationLabel(designation: SupportingStaffDesignation): string {
  return (NON_TECHNICAL_STAFF_DESIGNATION_LABELS as Record<string, string>)[designation] ?? designation;
}

export default function HODSupportingStaffPage() {
  const router = useRouter();
  const pathname = usePathname();
  const { collegeType, loading: collegeTypeLoading } = useCollegeType();
  // Not scope=own: the department's own staff plus its sub-departments' (the same set Add / Import accept).
  // The branches a sub-department only MANAGES are not included - a department's supporting staff belong to
  // that department alone.
  const { data, isPending: isLoading, isError, refetch } = useApiQuery<{ staff?: StaffRow[]; noDepartment?: boolean }>("/api/college/supporting-staff");
  const staff = data?.staff ?? [];
  const noDepartment = !!data?.noDepartment;

  useEffect(() => { if (isError) toast({ variant: "destructive", title: "Unable to load Supporting Staff" }); }, [isError]);

  const readOnlyAccess = useReadOnlyAccess();
  const passwordReset = useStaffPasswordReset(staff, (s) => !readOnlyAccess && canRoleResetStaffPassword("HOD", s) && !!(s.userUid as string));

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
          {passwordReset.rowButton(row)}
          <Button
            variant="ghost"
            size="sm"
            className="h-8 w-8 p-0"
            title="View profile"
            onClick={(e) => { e.stopPropagation(); router.push(`/hod/supporting-staff/${row.id}`); }}
          >
            <Eye className="h-4 w-4" /><span className="sr-only">View</span>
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
        actions={
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => exportSupportingStaffCsv(staff, "supporting_staff")}
              disabled={staff.length === 0}
            >
              <Download className="h-4 w-4 mr-2" />Export
            </Button>
            <Button variant="outline" onClick={() => router.push("/hod/supporting-staff/transfer")}>
              <ArrowRightLeft className="h-4 w-4 mr-2" />Staff Transfer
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

      {passwordReset.bar}

      <DataTable
        paginate
        data={staff}
        columns={readOnlyAccess ? columns : [passwordReset.selectColumn, ...columns]}
        isLoading={isLoading}
        keyExtractor={(r) => r.id}
        onRowClick={(row) => router.push(`/hod/supporting-staff/${row.id}`)}
        searchPlaceholder="Search by name, email, employee ID..."
        searchKeys={["legalName", "nameAsPerPan", "email", "employeeId"] as (keyof StaffRow)[]}
        emptyTitle="No Supporting Staff Records"
        emptyDescription={noDepartment
          ? "No department is assigned to your account. Ask the Principal to assign one."
          : "Add supporting staff members to maintain your department's staff records."}
        emptyAction={noDepartment ? undefined : <Button onClick={() => router.push("/hod/supporting-staff/new")}><UserPlus className="h-4 w-4 mr-2" />Add Staff</Button>}
      />

      {passwordReset.dialog}

      <PermanentDeletionCard
        kind="staff"
        onChanged={() => void refetch({ cancelRefetch: false })}
      />
    </div>
  );
}
