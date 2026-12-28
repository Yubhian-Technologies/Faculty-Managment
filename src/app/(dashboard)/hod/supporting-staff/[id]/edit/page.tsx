"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { SelectItem } from "@/components/ui/select";
import { SupportingStaffEditPage } from "@/components/supportingStaff/SupportingStaffEditPage";
import type { DesignationCatalogItem } from "@/types";

const LIST_PATH = "/hod/supporting-staff";

// Department isn't editable here - a staff record stays owned by the department it was created in
// (server-enforced, see /api/college/supporting-staff/[id] PATCH's HOD scope check). The form itself - the same
// look and tabs as the Add wizard - is the shared SupportingStaffEditPage.
export default function EditHodSupportingStaffPage() {
  const params = useParams<{ id: string }>();
  const [designationOptions, setDesignationOptions] = useState<string[]>([]);
  useEffect(() => {
    void (async () => {
      try {
        // The record's own department decides which designations are offered (a designation can be limited to departments).
        const rec = await fetch(`/api/college/supporting-staff/${params.id}`).then((r) => r.json() as Promise<{ staff?: { department?: string; designation?: string; staffCategory?: string } }>).catch(() => ({} as { staff?: { department?: string; designation?: string; staffCategory?: string } }));
        const dept = rec.staff?.department;
        // No department on the record = nothing to offer beyond the person's current designation (never the whole catalog).
        const res = dept ? await fetch(`/api/college/designations?category=${rec.staff?.staffCategory === "NON_TECHNICAL" ? "NON_TECHNICAL" : "TECHNICAL"}&department=${encodeURIComponent(dept)}`) : null;
        const data = (res ? await res.json() : {}) as { items?: DesignationCatalogItem[] };
        const names = (data.items ?? []).filter((d) => d.isActive).map((d) => d.name);
        // Keep the person's current designation selectable even if it is now limited to other departments.
        setDesignationOptions(rec.staff?.designation && !names.includes(rec.staff.designation) ? [rec.staff.designation, ...names] : names);
      } catch {
        // Non-fatal - the picker just stays empty until the admin's catalog loads.
      }
    })();
  }, [params.id]);

  return (
    <SupportingStaffEditPage
      staffId={params.id}
      title="Edit Supporting Staff"
      loadFailPath={LIST_PATH}
      backHref={LIST_PATH}
      backLabel="Back to Supporting Staff"
      afterSavePath={LIST_PATH}
      designationContent={designationOptions.map((v) => <SelectItem key={v} value={v}>{v}</SelectItem>)}
      departmentMode="locked"
      otherDesignationPlaceholder="e.g. Lab Technician"
    />
  );
}
