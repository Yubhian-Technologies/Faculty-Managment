"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { FacultyProfileModuleEditor, type FacultyEditRecord } from "@/components/faculty/FacultyProfileModuleEditor";
import { PROFILE_MODULES, SELF_EDIT_DISABLED_MODULES, type ProfileModuleKey } from "@/lib/faculty/profileModules";
import { useCollegeType } from "@/hooks/useCollegeType";
import { toast } from "@/hooks/useToast";
import { migrateUserDoc, migrateFacultyDoc } from "@/lib/faculty/fieldRenames";
import { personalRecordFromDoc, personalPatchBody } from "@/lib/faculty/personalRecord";
import { toDateInputValue } from "@/lib/utils";
import { diffAcademicProfile, isEmptyChanges } from "@/lib/faculty/academicProfileChanges";
import { blockOnBlankEntry } from "@/components/faculty/blankEntryGuard";

// research/financial are excluded from the hub entirely for this flow (see
// principal/staff/[uid]/page.tsx) - this guard is defense-in-depth against
// someone navigating here directly by URL.
export default function PrincipalStaffModuleEditPage() {
  const router = useRouter();
  const params = useParams<{ uid: string; module: string }>();
  const uid = params.uid;
  const moduleKey = params.module as ProfileModuleKey;
  const moduleDef = PROFILE_MODULES[moduleKey];
  const { collegeType } = useCollegeType();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [record, setRecord] = useState<FacultyEditRecord>({});
  // Set (switched-on colleges only) when this person's profile lives on their Faculty record: the form is
  // then filled from, and saved to, that record (section-scoped) instead of the login doc.
  const [facultySource, setFacultySource] = useState<{ recordId: string; academicProfile: FacultyEditRecord["academicProfile"] } | null>(null);

  useEffect(() => {
    fetch(`/api/college/users/${uid}`)
      .then((r) => r.json() as Promise<{ user?: Record<string, unknown>; error?: string }>)
      .then((data) => {
        if (!data.user) {
          toast({ variant: "destructive", title: data.error ?? "Staff account not found" });
          router.push("/principal/staff");
          return;
        }
        const m = migrateUserDoc(data.user);
        setName((m.name as string) ?? "");
        if (data.user.facultyRecordSource === true && typeof data.user.recordId === "string") {
          const f = migrateFacultyDoc(data.user);
          const academicProfile = (f.academicProfile as FacultyEditRecord["academicProfile"]) ?? {};
          setFacultySource({ recordId: data.user.recordId, academicProfile });
          setRecord({ ...personalRecordFromDoc(f, { ratificationHistory: true }), academicProfile });
          return;
        }
        setRecord({
          gender: (m.gender as string) ?? "",
          dateOfBirth: toDateInputValue(m.dateOfBirth as never) || undefined,
          legalName: (m.legalName as string) ?? "",
          fatherName: (m.fatherName as string) ?? "",
          motherName: (m.motherName as string) ?? "",
          religion: m.religion as never,
          caste: m.caste as never,
          subCaste: (m.subCaste as string) ?? "",
          aadharNo: (m.aadharNo as string) ?? "",
          panNo: (m.panNo as string) ?? "",
          passportNo: (m.passportNo as string) ?? "",
          bankAccountNumber: (m.bankAccountNumber as string) ?? "",
          ifscCode: (m.ifscCode as string) ?? "",
          bankName: (m.bankName as string) ?? "",
          bankBranch: (m.bankBranch as string) ?? "",
          bankOtherDetails: (m.bankOtherDetails as string) ?? "",
          emergencyContactName: (m.emergencyContactName as string) ?? "",
          emergencyContactRelation: (m.emergencyContactRelation as string) ?? "",
          emergencyContactMobileNo: (m.emergencyContactMobileNo as string) ?? "",
          ratificationStatus: (m.ratificationStatus as string) ?? "",
          ratificationProceedingsNumber: (m.ratificationProceedingsNumber as string) ?? "",
          ratificationDate: toDateInputValue(m.ratificationDate as never) || undefined,
          maritalStatus: (m.maritalStatus as string) ?? "",
          spouseName: (m.spouseName as string) ?? "",
          numberOfChildren: m.numberOfChildren as number | undefined,
          temporaryAddress: (m.temporaryAddress as string) ?? "",
          permanentAddressSameAsTemporary: (m.permanentAddressSameAsTemporary as boolean) ?? false,
          permanentAddress: (m.permanentAddress as string) ?? "",
          bloodGroup: (m.bloodGroup as string) ?? "",
          academicProfile: (m.academicProfile as FacultyEditRecord["academicProfile"]) ?? {},
        });
      })
      .catch(() => toast({ variant: "destructive", title: "Unable to load staff account" }))
      .finally(() => setLoading(false));
  }, [uid, router]);

  function patch(next: Partial<FacultyEditRecord>) {
    setRecord((r) => ({ ...r, ...next }));
  }

  async function handleSave() {
    if (blockOnBlankEntry(moduleKey, record.academicProfile)) return;
    setSaving(true);
    try {
      let body: Record<string, unknown> =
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

      if (facultySource) {
        if (moduleKey === "personal") {
          body = personalPatchBody(record, { ratificationHistory: true });
        } else {
          const academicProfileChanges = diffAcademicProfile(facultySource.academicProfile, record.academicProfile);
          if (isEmptyChanges(academicProfileChanges)) {
            toast({ variant: "success", title: "No changes to save" });
            router.push(`/principal/staff/${uid}/${moduleKey}`);
            return;
          }
          body = { academicProfileChanges };
        }
      }

      const res = await fetch(facultySource ? `/api/college/faculty/${facultySource.recordId}` : `/api/college/users/${uid}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error();

      toast({ variant: "success", title: "Saved" });
      router.push(`/principal/staff/${uid}/${moduleKey}`);
    } catch {
      toast({ variant: "destructive", title: "Unable to save" });
    } finally {
      setSaving(false);
    }
  }

  if (!moduleDef) return <p className="text-sm text-muted-foreground">Unknown section.</p>;

  if (SELF_EDIT_DISABLED_MODULES.includes(moduleKey)) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={`Edit ${moduleDef.label}`}
          description={name}
          note={moduleDef.description}
          actions={
            <Button variant="outline" asChild>
              <Link href={`/principal/staff/${uid}/${moduleKey}`}><ArrowLeft className="h-4 w-4 mr-2" />Back</Link>
            </Button>
          }
        />
        <Card><CardContent className="p-6 text-sm text-muted-foreground">This section isn&apos;t editable here.</CardContent></Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Edit ${moduleDef.label}`}
        description={name}
        note={moduleDef.description}
        actions={
          <Button variant="outline" asChild>
            <Link href={`/principal/staff/${uid}/${moduleKey}`}><ArrowLeft className="h-4 w-4 mr-2" />Back</Link>
          </Button>
        }
      />

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <Card>
          <CardContent className="pt-6 space-y-6">
            <FacultyProfileModuleEditor
              moduleKey={moduleKey}
              record={record}
              onChange={patch}
              facultyId={facultySource?.recordId ?? uid}
              includeTeachingAssignment={false}
              collegeType={collegeType}
              ratificationHistory={!!facultySource}
            />
            <div className="flex justify-end gap-3 pt-4 border-t">
              <Button variant="outline" onClick={() => router.push(`/principal/staff/${uid}/${moduleKey}`)}>Cancel</Button>
              <Button onClick={handleSave} loading={saving}>Save Changes</Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
