"use client";

import { use } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { PrincipalLeaveRegister } from "@/components/leave/PrincipalLeaveRegister";
import { NON_DEPARTMENTAL_STAFF_ROLES } from "@/lib/leave/nonDepartmentalStaffRoles";
import { ROLE_LABELS } from "@/types";
import type { Department, UserRole } from "@/types";

export default function PrincipalLeaveHistoryDepartmentPage({ params }: { params: Promise<{ deptId: string }> }) {
  const { deptId } = use(params);
  const router = useRouter();
  const staffRole = NON_DEPARTMENTAL_STAFF_ROLES.includes(deptId as UserRole) ? (deptId as UserRole) : null;

  const { data: departments } = useQuery({
    queryKey: ["principal-leave-history-departments-all"],
    queryFn: () =>
      fetchDepartments()
        .then((r) => r.json() as Promise<{ departments: Department[] }>)
        .then((d) => d.departments ?? []),
    enabled: !staffRole,
  });
  const department = departments?.find((dept) => dept.id === deptId);
  const title = staffRole ? `${ROLE_LABELS[staffRole]} - Leave History` : department ? `${department.name} - Leave History` : "Leave History";

  return (
    <div className="space-y-6">
      <PageHeader
        title={title}
        description={
          staffRole
            ? `Monthly leave register for ${ROLE_LABELS[staffRole]} - click an employee to view their full history`
            : "Monthly leave register - click an employee to view their full history"
        }
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/principal/leave-history">
              <ArrowLeft className="h-4 w-4 mr-1" />
              Back
            </Link>
          </Button>
        }
      />
      <PrincipalLeaveRegister deptId={deptId} onSelectDept={(id) => router.push(`/principal/leave-history/${id}`)} />
    </div>
  );
}
