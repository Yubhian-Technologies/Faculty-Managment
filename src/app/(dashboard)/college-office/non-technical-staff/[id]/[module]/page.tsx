"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Pencil } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { SupportingStaffModuleContent } from "@/components/supportingStaff/SupportingStaffModuleContent";
import { SUPPORTING_STAFF_MODULES, type SupportingStaffModuleKey } from "@/lib/supportingStaff/profileModules";
import { supportingStaffDisplayName } from "@/lib/supportingStaff/supportingStaffDisplayName";
import { useAuthStore } from "@/store/authStore";
import { staffGroupOf } from "@/lib/supportingStaff/staffGroup";
import { toast } from "@/hooks/useToast";
import type { SupportingStaffMember } from "@/types";

// Also mounted at /principal/staff/non-technical/[id]/[module] (re-exported
// from there) - listPath/detailBasePath below pick the right destination for
// whichever route rendered this, same isCollegeLevel pattern as
// hod/faculty/new/page.tsx.
export default function NonTechnicalStaffModulePage() {
  const router = useRouter();
  const params = useParams<{ id: string; module: string }>();
  const staffId = params.id;
  const moduleKey = params.module as SupportingStaffModuleKey;
  const moduleDef = SUPPORTING_STAFF_MODULES[moduleKey];
  const user = useAuthStore((s) => s.user);
  const isCollegeLevel = user?.role === "PRINCIPAL" || user?.role === "VICE_PRINCIPAL";
  const isLibrary = user?.role === "LIBRARY";
  const listPath = isLibrary ? "/library/staff" : isCollegeLevel ? "/principal/staff" : "/college-office/non-technical-staff";
  const detailBasePath = isLibrary ? "/library/staff" : isCollegeLevel ? "/principal/staff/non-technical" : "/college-office/non-technical-staff";

  const [staff, setStaff] = useState<Partial<SupportingStaffMember> | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!moduleDef) return;
    fetch(`/api/college/supporting-staff/${staffId}`)
      .then((r) => r.json() as Promise<{ staff?: Partial<SupportingStaffMember> }>)
      .then((d) => {
        if (!d.staff) {
          toast({ variant: "destructive", title: "Staff record not found" });
          router.push(listPath);
          return;
        }
        setStaff(d.staff);
      })
      .catch(() => toast({ variant: "destructive", title: "Unable to load staff record" }))
      .finally(() => setIsLoading(false));
  }, [staffId, moduleDef, router, listPath]);

  if (!moduleDef) {
    return <p className="text-sm text-muted-foreground">Unknown section.</p>;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={moduleDef.label}
        description={supportingStaffDisplayName(staff)}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" asChild>
              <Link href={`${detailBasePath}/${staffId}`}><ArrowLeft className="h-4 w-4 mr-2" />Back</Link>
            </Button>
            {/* Department staff are the HOD's: the College Office only views them. */}
            {staff && !(user?.role === "COLLEGE_OFFICE" && staffGroupOf(staff) === "DEPT") && (
              <Button asChild>
                <Link href={`${detailBasePath}/${staffId}/${moduleKey}/edit`}><Pencil className="h-4 w-4 mr-2" />Edit</Link>
              </Button>
            )}
          </div>
        }
      />

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : staff ? (
        <SupportingStaffModuleContent moduleKey={moduleKey} staff={staff} />
      ) : null}
    </div>
  );
}
