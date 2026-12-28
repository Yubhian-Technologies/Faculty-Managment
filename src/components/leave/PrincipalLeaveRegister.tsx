"use client";

import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { ChevronRight, Layers } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { LeaveHistoryReport } from "@/components/leave/LeaveHistoryReport";
import { NON_DEPARTMENTAL_STAFF_ROLES } from "@/lib/leave/nonDepartmentalStaffRoles";
import { ROLE_LABELS } from "@/types";
import type { Department, UserRole } from "@/types";

/** The Principal / Vice Principal's register of ONE department (or college-wide role): its sub-department cards and the
 *  same monthly register the HOD sees. Used by the Leave Register page and by its per-department address. */
export function PrincipalLeaveRegister({ deptId, onSelectDept }: { deptId: string; onSelectDept: (id: string) => void }) {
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
  // A parent's sub-departments get their own register (day-to-day leave is tracked per the sub-HOD who runs it).
  const subDepartments = department?.hasSubDepartments ? (departments ?? []).filter((dept) => dept.parentDepartmentId === department.id) : [];

  return (
    <div className="space-y-6">
      {subDepartments.length > 0 && (
        <div className="space-y-3">
          <p className="text-sm font-medium text-muted-foreground">Sub-Departments</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {subDepartments.map((sub) => (
              <Card
                key={sub.id}
                className="cursor-pointer hover:border-primary hover:shadow-md transition-all duration-200"
                onClick={() => onSelectDept(sub.id)}
              >
                <CardContent className="p-5 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="h-10 w-10 rounded-lg bg-primary/10 flex items-center justify-center">
                      <Layers className="h-5 w-5 text-primary" />
                    </div>
                    <div>
                      <p className="font-medium">{sub.name}</p>
                      <p className="text-xs text-muted-foreground">{sub.code}</p>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted-foreground" />
                </CardContent>
              </Card>
            ))}
          </div>
          <p className="text-sm font-medium text-muted-foreground pt-2">{department?.name}</p>
        </div>
      )}

      <LeaveHistoryReport
        apiUrl={`/api/college/leave-history-report?departmentId=${deptId}`}
        queryKey={["principal-leave-history-report", deptId]}
        employeeHrefBase={`/principal/leave-history/${deptId}`}
        emptyTitle={staffRole ? `No ${ROLE_LABELS[staffRole]} with a login yet` : "No faculty with a login in this department yet"}
        showCategoryFilter={!staffRole}
      />
    </div>
  );
}
