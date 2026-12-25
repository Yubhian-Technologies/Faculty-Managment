"use client";

import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ActiveLeaveNowCard } from "@/components/leave/ActiveLeaveNowCard";
import { PrincipalLeaveRegister } from "@/components/leave/PrincipalLeaveRegister";
import { NON_DEPARTMENTAL_STAFF_ROLES } from "@/lib/leave/nonDepartmentalStaffRoles";
import { ROLE_LABELS } from "@/types";
import type { Department } from "@/types";

// Same page as the HOD's Leave Register - the monthly register is open straight away - with one extra control: a
// Principal / Vice Principal sees every department (and each college-wide role), so they choose whose register to view.
export default function PrincipalLeaveHistoryDepartmentsPage() {
  const [picked, setPicked] = useState("");

  const { data: departments = [], isLoading } = useQuery({
    queryKey: ["principal-leave-history-departments"],
    queryFn: () =>
      fetchDepartments()
        .then((r) => r.json() as Promise<{ departments: Department[] }>)
        .then((d) => d.departments ?? []),
  });

  // Keyed by department name (how LeaveRequest.department is stored).
  const { data: absentToday = {} } = useQuery({
    queryKey: ["principal-leave-history-absent-today"],
    queryFn: () =>
      fetch("/api/college/leave-history-report/absent-today")
        .then((r) => r.json() as Promise<{ counts: Record<string, number> }>)
        .then((d) => d.counts ?? {}),
  });

  // Sub-departments are reached from their parent's register, so they aren't peers of it here.
  const topLevelDepartments = departments.filter((d) => !d.parentDepartmentId);
  const selected = picked || topLevelDepartments[0]?.id || "";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Leave Register"
        description="Monthly leave records for every department. Choose a department or role, then select a faculty member to view their complete leave history and details."
      />
      <ActiveLeaveNowCard />

      <div className="max-w-md space-y-2">
        <Label>Department / Role</Label>
        <Select value={selected} onValueChange={setPicked} disabled={isLoading || !selected}>
          <SelectTrigger>
            <SelectValue placeholder={isLoading ? "Loading..." : "No departments yet"} />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectLabel>Departments</SelectLabel>
              {topLevelDepartments.map((d) => (
                <SelectItem key={d.id} value={d.id}>
                  {d.name} ({d.code})
                  {!!absentToday[d.name] && ` — ${absentToday[d.name]} absent today`}
                </SelectItem>
              ))}
            </SelectGroup>
            {/* College-wide roles never belong to a department, so each has its own register. */}
            <SelectGroup>
              <SelectLabel>Roles</SelectLabel>
              {NON_DEPARTMENTAL_STAFF_ROLES.map((role) => (
                <SelectItem key={role} value={role}>{ROLE_LABELS[role]}</SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      {selected && <PrincipalLeaveRegister key={selected} deptId={selected} onSelectDept={setPicked} />}
    </div>
  );
}
