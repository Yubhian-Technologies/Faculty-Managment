"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useAuthStore } from "@/store/authStore";
import { getUserById } from "@/lib/firestore/users";
import { migrateUserDoc } from "@/lib/faculty/fieldRenames";
import { toDateInputValue } from "@/lib/utils";
import { FacultyProfileModuleEditor, type FacultyEditRecord } from "@/components/faculty/FacultyProfileModuleEditor";
import { PROFILE_MODULES, SELF_EDIT_DISABLED_MODULES, type ProfileModuleKey } from "@/lib/faculty/profileModules";
import { useCollegeType } from "@/hooks/useCollegeType";
import { toast } from "@/hooks/useToast";
import { FacultyProfileRedirect } from "@/components/faculty/FacultyProfileRedirect";
import { blockOnBlankEntry } from "@/components/faculty/blankEntryGuard";

// Principal/VP have no FacultyMember record - seeds directly from useAuth()'s
// user (same source their View side already uses), PATCHes /api/college/users/me.
function PrincipalProfileModuleEditPageContent() {
  const router = useRouter();
  const params = useParams<{ module: string }>();
  const moduleKey = params.module as ProfileModuleKey;
  const moduleDef = PROFILE_MODULES[moduleKey];
  const { user } = useAuth();
  const setUser = useAuthStore((s) => s.setUser);
  const { collegeType } = useCollegeType();

  const [saving, setSaving] = useState(false);
  const [record, setRecord] = useState<FacultyEditRecord>({});

  useEffect(() => {
    if (!user) return;
    // Lift legacy personal key names (an auth profile from an un-migrated doc) to the current ones.
    const u = migrateUserDoc(user as unknown as Record<string, unknown>) as unknown as NonNullable<typeof user>;
    setRecord({
      gender: u.gender ?? "",
      dateOfBirth: toDateInputValue(u.dateOfBirth as never) || undefined,
      legalName: u.legalName ?? "",
      fatherName: u.fatherName ?? "",
      motherName: u.motherName ?? "",
      religion: u.religion,
      caste: u.caste,
      subCaste: u.subCaste ?? "",
      aadharNo: u.aadharNo ?? "",
      panNo: u.panNo ?? "",
      passportNo: u.passportNo ?? "",
      bankAccountNumber: u.bankAccountNumber ?? "",
      ifscCode: u.ifscCode ?? "",
      bankName: u.bankName ?? "",
      bankBranch: u.bankBranch ?? "",
      bankOtherDetails: u.bankOtherDetails ?? "",
      emergencyContactName: u.emergencyContactName ?? "",
      emergencyContactRelation: u.emergencyContactRelation ?? "",
      emergencyContactMobileNo: u.emergencyContactMobileNo ?? "",
      ratificationStatus: u.ratificationStatus ?? "",
      ratificationProceedingsNumber: u.ratificationProceedingsNumber ?? "",
      ratificationDate: toDateInputValue(u.ratificationDate as never) || undefined,
      maritalStatus: u.maritalStatus ?? "",
      spouseName: u.spouseName ?? "",
      numberOfChildren: u.numberOfChildren,
      temporaryAddress: u.temporaryAddress ?? "",
      permanentAddressSameAsTemporary: u.permanentAddressSameAsTemporary ?? false,
      permanentAddress: u.permanentAddress ?? "",
      bloodGroup: u.bloodGroup ?? "",
      academicProfile: u.academicProfile ?? {},
    });
  }, [user]);

  function patch(next: Partial<FacultyEditRecord>) {
    setRecord((r) => ({ ...r, ...next }));
  }

  async function handleSave() {
    if (blockOnBlankEntry(moduleKey, record.academicProfile)) return;
    setSaving(true);
    try {
      const body: Record<string, unknown> =
        moduleKey === "personal"
          ? {
              gender: record.gender, dateOfBirth: record.dateOfBirth, legalName: record.legalName,
              fatherName: record.fatherName, motherName: record.motherName, religion: record.religion,
              caste: record.caste, subCaste: record.subCaste, aadharNo: record.aadharNo, panNo: record.panNo,
              passportNo: record.passportNo,
              bankAccountNumber: record.bankAccountNumber, ifscCode: record.ifscCode,
              bankName: record.bankName, bankBranch: record.bankBranch, bankOtherDetails: record.bankOtherDetails,
              emergencyContactName: record.emergencyContactName, emergencyContactRelation: record.emergencyContactRelation,
              emergencyContactMobileNo: record.emergencyContactMobileNo, ratificationStatus: record.ratificationStatus,
              ratificationProceedingsNumber: record.ratificationProceedingsNumber,
              ratificationDate: record.ratificationDate, maritalStatus: record.maritalStatus, spouseName: record.spouseName,
              numberOfChildren: record.numberOfChildren,
              temporaryAddress: record.temporaryAddress, permanentAddressSameAsTemporary: record.permanentAddressSameAsTemporary,
              permanentAddress: record.permanentAddress, bloodGroup: record.bloodGroup,
            }
          : { academicProfile: record.academicProfile };

      const res = await fetch("/api/college/users/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error();

      toast({ variant: "success", title: "Saved" });

      if (user) {
        try {
          const freshProfile = await getUserById(user.collegeId, user.uid);
          if (freshProfile) setUser(freshProfile);
        } catch {
          // non-fatal - profile was saved; TopBar catches up on next load
        }
      }
      router.push(`/principal/profile/${moduleKey}`);
    } catch {
      toast({ variant: "destructive", title: "Unable to save" });
    } finally {
      setSaving(false);
    }
  }

  if (!user || !moduleDef) return <p className="text-sm text-muted-foreground">{!user ? "Loading…" : "Unknown section."}</p>;

  if (SELF_EDIT_DISABLED_MODULES.includes(moduleKey)) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={`Edit ${moduleDef.label}`}
          note={moduleDef.description}
          actions={
            <Button variant="outline" asChild>
              <Link href={`/principal/profile/${moduleKey}`}><ArrowLeft className="h-4 w-4 mr-2" />Back</Link>
            </Button>
          }
        />
        <Card><CardContent className="p-6 text-sm text-muted-foreground">This section isn&apos;t self-editable.</CardContent></Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Edit ${moduleDef.label}`}
        note={moduleDef.description}
        actions={
          <Button variant="outline" asChild>
            <Link href={`/principal/profile/${moduleKey}`}><ArrowLeft className="h-4 w-4 mr-2" />Back</Link>
          </Button>
        }
      />

      <Card>
        <CardContent className="pt-6 space-y-6">
          <FacultyProfileModuleEditor
            moduleKey={moduleKey}
            record={record}
            onChange={patch}
            facultyId={user.uid}
            includeTeachingAssignment={false}
            collegeType={collegeType}
          />
          <div className="flex justify-end gap-3 pt-4 border-t">
            <Button variant="outline" onClick={() => router.push(`/principal/profile/${moduleKey}`)}>Cancel</Button>
            <Button onClick={handleSave} loading={saving}>Save Changes</Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// A login that has a faculty record is taken to the one faculty profile (the avatar's); anyone else keeps this page.
export default function PrincipalProfileModuleEditPage() {
  return <FacultyProfileRedirect><PrincipalProfileModuleEditPageContent /></FacultyProfileRedirect>;
}
