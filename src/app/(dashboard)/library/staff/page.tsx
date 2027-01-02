"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { UserPlus, Eye, Download } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { ErrorState } from "@/components/shared/ErrorState";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar } from "@/components/shared/Avatar";
import { supportingStaffDisplayName } from "@/lib/supportingStaff/supportingStaffDisplayName";
import { staffEmployeeCategoryLabel } from "@/lib/supportingStaff/employeeCategory";
import { exportSupportingStaffCsv } from "@/lib/supportingStaff/exportCsv";
import { NON_TECHNICAL_STAFF_DESIGNATION_LABELS, FACULTY_STATUS_LABELS } from "@/types";
import type { SupportingStaffMember, SupportingStaffDesignation, FacultyStatus } from "@/types";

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

// Library's own staff roster - same GET /api/college/supporting-staff the
// College Office list uses, but that route scopes it to the "Library" unit
// automatically for role LIBRARY (see api/college/supporting-staff/route.ts),
// so this list never needs a department filter of its own.
export default function LibraryStaffPage() {
  const router = useRouter();
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  async function load() {
    setIsLoading(true);
    setFailed(false);
    try {
      const res = await fetch("/api/college/supporting-staff?unit=library");
      if (!res.ok) throw new Error("staff");
      const data = (await res.json()) as { staff?: StaffRow[] };
      setStaff(data.staff ?? []);
    } catch {
      setFailed(true);
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const roleName = (row: StaffRow) => (row.designation === "OTHER" && row.otherDesignationTitle ? row.otherDesignationTitle : designationLabel(row.designation));
  const statusBadge = (row: StaffRow) => <Badge variant={STATUS_VARIANTS[row.status] ?? "secondary"}>{FACULTY_STATUS_LABELS[row.status] ?? row.status}</Badge>;

  // On a phone the table keeps two columns: the person with role and status under the name, and the view button.
  const columns: Column<StaffRow>[] = [
    {
      key: "name",
      header: "Staff Member",
      className: "whitespace-normal",
      render: (row) => (
        <div className="flex items-start gap-3 min-w-0">
          <Avatar name={supportingStaffDisplayName(row) || "?"} photoUrl={row.profilePhotoUrl} size="sm" className="mt-0.5" />
          <div className="space-y-0.5 min-w-0 break-all">
            <p className="break-words font-medium leading-tight">{supportingStaffDisplayName(row)}</p>
            {row.collegeEmail && <p className="text-xs text-muted-foreground">{row.collegeEmail}</p>}
            <p className="text-xs text-muted-foreground">ID: {row.employeeId}</p>
            <div className="flex flex-wrap items-center gap-2 break-normal pt-1 md:hidden">
              <span className="text-xs text-muted-foreground">{roleName(row)}</span>
              {statusBadge(row)}
            </div>
          </div>
        </div>
      ),
    },
    {
      key: "designation",
      header: "Role",
      hideOnMobile: true,
      render: (row) => (
        <div className="space-y-0.5">
          <p className="text-sm font-medium">{roleName(row)}</p>
          {row.employeeCategory && <p className="text-xs text-muted-foreground">{staffEmployeeCategoryLabel(row.employeeCategory)}</p>}
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      hideOnMobile: true,
      render: statusBadge,
    },
    {
      key: "actions",
      header: "Actions",
      className: "w-px",
      render: (row) => (
        <Button
          variant="ghost"
          size="icon"
          title="View Profile"
          aria-label={`View profile of ${supportingStaffDisplayName(row)}`}
          onClick={(e) => { e.stopPropagation(); router.push(`/library/staff/${row.id}`); }}
        >
          <Eye className="h-4 w-4" />
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Library Staff"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => exportSupportingStaffCsv(staff, "library_staff")} disabled={staff.length === 0}>
              <Download className="h-4 w-4 mr-2" />Export
            </Button>
            <Button onClick={() => router.push("/library/staff/new")}>
              <UserPlus className="h-4 w-4 mr-2" />Add Staff
            </Button>
          </div>
        }
      />

      {failed && !isLoading ? <ErrorState title="Unable to load the staff." onRetry={() => void load()} /> : (
      <DataTable
        data={staff}
        columns={columns}
        isLoading={isLoading}
        keyExtractor={(r) => r.id}
        searchPlaceholder="Search by name, email, employee ID..."
        searchKeys={["legalName", "nameAsPerPan", "email", "employeeId"] as (keyof StaffRow)[]}
        emptyTitle="No Library staff yet"
        emptyDescription="Add staff to build your Library unit's records."
        emptyArt="team"
        emptyAction={<Button onClick={() => router.push("/library/staff/new")}><UserPlus className="h-4 w-4" />Add Staff</Button>}
      />
      )}

    </div>
  );
}
