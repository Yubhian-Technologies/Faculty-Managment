"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { SupportingStaffProfileHub } from "@/components/supportingStaff/SupportingStaffProfileHub";
import { ResetStaffPasswordDialog } from "@/components/supportingStaff/ResetStaffPasswordDialog";
import { useReadOnlyAccess } from "@/hooks/useReadOnlyAccess";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { supportingStaffDisplayName } from "@/lib/supportingStaff/supportingStaffDisplayName";
import { toast } from "@/hooks/useToast";
import type { SupportingStaffMember } from "@/types";

export default function HodSupportingStaffViewPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const staffId = params.id;

  const [staff, setStaff] = useState<Partial<SupportingStaffMember> | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [confirmingReRegister, setConfirmingReRegister] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);
  const readOnlyAccess = useReadOnlyAccess();

  useEffect(() => {
    fetch(`/api/college/supporting-staff/${staffId}`)
      .then((r) => r.json() as Promise<{ staff?: Partial<SupportingStaffMember>; error?: string }>)
      .then((d) => {
        if (!d.staff) {
          toast({ variant: "destructive", title: d.error ?? "Staff record not found" });
          router.push("/hod/supporting-staff");
          return;
        }
        setStaff(d.staff);
      })
      .catch(() => toast({ variant: "destructive", title: "Unable to load staff record" }))
      .finally(() => setIsLoading(false));
  }, [staffId, router]);

  async function handleReRegisterFace() {
    setIsResetting(true);
    try {
      const res = await fetch("/api/college/attendance/face-registration/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ staffId }),
      });
      const json = await res.json() as { error?: string };
      if (!res.ok) {
        toast({ variant: "destructive", title: json.error ?? "Unable to reset face registration." });
        return;
      }
      toast({ title: "Check-in registration reset." });
      setConfirmingReRegister(false);
    } catch {
      toast({ variant: "destructive", title: "Unable to reset face registration." });
    } finally {
      setIsResetting(false);
    }
  }

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!staff) return null;

  const name = supportingStaffDisplayName(staff) || "This staff member";

  return (
    <>
      <SupportingStaffProfileHub
        staff={staff}
        basePath={`/hod/supporting-staff/${staffId}`}
        backHref="/hod/supporting-staff"
        editHref={`/hod/supporting-staff/${staffId}/edit`}
        editSections
        onResetPassword={staff.userUid && !readOnlyAccess ? () => setResettingPassword(true) : undefined}
        onReRegisterFace={staff.userUid ? () => setConfirmingReRegister(true) : undefined}
      />

      {resettingPassword && (
        <ResetStaffPasswordDialog staff={[{ id: staffId, name }]} onClose={() => setResettingPassword(false)} />
      )}

      <ConfirmDialog
        open={confirmingReRegister}
        onOpenChange={(open) => { if (!open) setConfirmingReRegister(false); }}
        title="Re-register face?"
        description={`${name}'s registered face and phone will stop working for check-in. They register again from My Attendance.`}
        confirmLabel="Re-register Face"
        onConfirm={() => void handleReRegisterFace()}
        loading={isResetting}
      />
    </>
  );
}
