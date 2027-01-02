"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Trash2, User, UserPen } from "lucide-react";
import { WizardPage, WizardHero, WizardStepper, WizardStepHeader, type ChromeStep } from "@/components/shared/WizardChrome";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AvatarUploadField } from "@/components/shared/AvatarUploadField";
import { TextInput } from "@/components/shared/ProfileFieldPrimitives";
import { HIGHEST_QUALIFICATION_OPTIONS } from "@/lib/import/fieldConstraints";
import { normalizeHighestQualification } from "@/lib/faculty/highestQualification";
import { honorificForPhd } from "@/lib/faculty/phdHonorific";
import { PHONE_REGEX, EMAIL_REGEX, APAAR_REGEX } from "@/lib/validations";
import { toast } from "@/hooks/useToast";
import { migrateFacultyDoc } from "@/lib/faculty/fieldRenames";
import { toDateInputValue } from "@/lib/utils";
import { designationLabel } from "@/lib/designations/config";
import { designationsForCategory } from "@/lib/designations/categoryMap";
import { FacultyProfileModuleEditor, type FacultyEditRecord } from "@/components/faculty/FacultyProfileModuleEditor";
import { getMissingRequiredPersonalFields, FACULTY_REQUIRED_PERSONAL_FIELDS } from "@/components/shared/PersonalDetailsFields";
import { getFacultyProfileModules, type ProfileModuleKey } from "@/lib/faculty/profileModules";
import { syncTeachingAssignments } from "@/lib/teaching/syncTeachingAssignments";
import { readPreviousTeachingAssignments } from "@/lib/faculty/previousTeaching";
import { savePreviousTeachingAssignments, samePreviousTeaching } from "@/lib/faculty/savePreviousTeaching";
import type { PreviousTeachingAssignment } from "@/types";
import type { StagedTeachingRow } from "@/components/faculty/TeachingAssignmentsEditor";
import { useCollegeType } from "@/hooks/useCollegeType";
import { personalRecordFromDoc, personalPatchBody } from "@/lib/faculty/personalRecord";
import { diffAcademicProfile, isEmptyChanges } from "@/lib/faculty/academicProfileChanges";
import { degreeTypeError } from "@/lib/faculty/degreeType";
import {
  categoriesInGroup, categoryGroupOf, employeeCategoriesFor, employmentGroupsFor, EMPLOYMENT_GROUP_LABELS, type FacultyGroup,
} from "@/lib/faculty/facultyGroup";
import { EMPLOYEE_CATEGORY_LABELS } from "@/types";
import { useAuthStore } from "@/store/authStore";
import { FACULTY_STATUS_LABELS, MANUALLY_SELECTABLE_FACULTY_STATUS_VALUES, FACULTY_STATUS_DATE_FIELD, FACULTY_STATUS_DATE_LABELS } from "@/types";
import type { DesignationCatalogItem, Designation, EmployeeCategory, FacultyStatus, HonorificCatalogItem } from "@/types";

// Sentinel for the "Others" row - matches hod/faculty/new/page.tsx's own
// highest-qualification picker.
const OTHER_QUALIFICATION = "__OTHER__";
// Sentinel for "no honorific" - matches hod/faculty/new/page.tsx's own picker.
const NO_HONORIFIC = "__none__";

interface IdentityForm {
  honorific: string;
  legalName: string;
  apaarFacultyId: string;
  designation: Designation | "";
  employeeCategory: EmployeeCategory | "";
  status: FacultyStatus;
  resignedDate: string;
  retiredDate: string;
  retainershipDate: string;
  highestQualification: string;
  specialization: string;
  joiningDate: string;
  aicteFacultyId: string;
  email: string;
  mobileNo: string;
}

const EMPTY_FORM: IdentityForm = {
  honorific: "", legalName: "", apaarFacultyId: "", designation: "", employeeCategory: "", status: "ACTIVE",
  resignedDate: "", retiredDate: "", retainershipDate: "",
  highestQualification: "", specialization: "", joiningDate: "", aicteFacultyId: "",
  email: "", mobileNo: "",
};

// Identity & Employment editor for an EXISTING faculty member - the Add
// Faculty wizard's "core" step has no edit-time equivalent anywhere else, so
// Designation/Employee Category/Date of Joining/AICTE details etc. were only
// ever settable at creation. Employee ID, College Email (login username) and
// the login password are deliberately locked here - changing an Employee ID
// or College Email has cross-college uniqueness/login implications handled
// by dedicated flows elsewhere (not this form), and the password is set via
// the faculty list's own "Set Login" action.
//
// Shared by every role that edits a faculty record (HOD, Principal/College
// Admin) - each passes its own route so saves/cancels land back on that role's
// own detail page: `detailHref` is the faculty member's profile hub, `listHref`
// the roster to fall back to when the record can't be loaded.
export function FacultyIdentityEditPage({
  facultyId, detailHref, listHref,
}: { facultyId: string; detailHref: string; listHref: string }) {
  const router = useRouter();
  const role = useAuthStore((s) => s.user?.role);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [employeeId, setEmployeeId] = useState("");
  const [collegeEmail, setCollegeEmail] = useState("");
  const [department, setDepartment] = useState("");
  const [form, setForm] = useState<IdentityForm>(EMPTY_FORM);
  // Employment Group -> Employee Category: the group only narrows the list (worked out from the saved category, never
  // stored). The saved category always stays selectable; the Office-Only mark is managed on its own page.
  const [editGroup, setEditGroup] = useState<FacultyGroup | "">("");
  const [savedCategory, setSavedCategory] = useState("");
  const [isOfficeOnly, setIsOfficeOnly] = useState(false);
  const [qualIsOther, setQualIsOther] = useState(false);
  const [extraPhones, setExtraPhones] = useState<{ label?: string; number: string }[]>([]);
  const [photoUrl, setPhotoUrl] = useState<string | undefined>(undefined);
  // With a Promotion History on file, that history (College Office > Promotion & Salary) decides the
  // current designation - the server rejects a different value here, so the field is read-only.
  const [designationManaged, setDesignationManaged] = useState(false);
  // The catalog's Faculty designations with the Employee Categories each is meant for (empty = every category).
  const [designationCatalog, setDesignationCatalog] = useState<{ name: string; employeeCategories?: string[] }[]>([]);
  const { collegeType } = useCollegeType();
  // Same step-pill pattern as the Add Faculty wizard (hod/faculty/new) -
  // "Identity & Employment" plus one tab per profile module, one section
  // visible at a time instead of a long scrolling accordion. No "Review &
  // Submit" tab here - that's specific to the create wizard's one-shot
  // submission; each tab here already saves independently on its own.
  type EditTabKey = "core" | ProfileModuleKey;
  const tabs: (ChromeStep & { key: EditTabKey })[] = [
    { key: "core", label: "Identity & Employment", icon: User, description: "Official ID, department, designation and employment status." },
    ...getFacultyProfileModules().map((m) => ({ key: m.key, label: m.label, icon: m.icon, description: m.description })),
  ];
  const [activeTab, setActiveTab] = useState<EditTabKey>("core");

  // Every OTHER module (Personal Details, Academic Qualification, ...) is
  // editable right here too now, not just Identity & Employment - see the
  // Accordion below. Same record shape / load-once-diff-on-save logic
  // [id]/[module]/edit/page.tsx already uses per module, just all loaded
  // together so "Edit Details" is genuinely one stop for everything, while
  // that per-module page (reached from each View tile) keeps working
  // exactly as before for anyone who lands there directly.
  const [record, setRecord] = useState<FacultyEditRecord>({});
  const [originalAcademicProfile, setOriginalAcademicProfile] = useState<FacultyEditRecord["academicProfile"]>({});
  const [teachingRows, setTeachingRows] = useState<StagedTeachingRow[]>([]);
  const [originalTeachingRows, setOriginalTeachingRows] = useState<StagedTeachingRow[]>([]);
  // Free-text Previous Teaching Assignments, as loaded and as edited (see lib/faculty/previousTeaching.ts).
  const [previousRecords, setPreviousRecords] = useState<PreviousTeachingAssignment[]>([]);
  const [originalPrevious, setOriginalPrevious] = useState<PreviousTeachingAssignment[]>([]);
  const [savingModule, setSavingModule] = useState<ProfileModuleKey | null>(null);
  // The record's `updatedAt` as this page last saw it (a save over someone else's change is refused).
  const version = useRef<unknown>(undefined);

  useEffect(() => {
    fetch(`/api/college/faculty/${facultyId}`)
      .then((r) => r.json() as Promise<{ faculty?: Record<string, unknown>; error?: string }>)
      .then((data) => {
        if (!data.faculty) {
          toast({ variant: "destructive", title: "Faculty record not found" });
          router.push(listHref);
          return;
        }
        version.current = data.faculty.updatedAt;
        const m = migrateFacultyDoc(data.faculty);
        setEmployeeId((m.employeeId as string) ?? "");
        setCollegeEmail((m.collegeEmail as string) ?? "");
        setDepartment((m.department as string) ?? "");
        const previous = readPreviousTeachingAssignments(m as { previousTeachingAssignments?: unknown });
        setPreviousRecords(previous);
        setOriginalPrevious(previous);
        const academicProfile = (m.academicProfile as FacultyEditRecord["academicProfile"]) ?? {};
        setOriginalAcademicProfile(academicProfile);
        setRecord({
          ...personalRecordFromDoc(m, { ratificationHistory: true }),
          academicProfile,
          joiningLetterUrl: (m.joiningLetterUrl as string) ?? "",
          appointmentLetterUrl: (m.appointmentLetterUrl as string) ?? "",
          resumeUrl: (m.resumeUrl as string) ?? "",
        });
        const highestQualification = normalizeHighestQualification(m.highestQualification);
        setQualIsOther(!!highestQualification && !(HIGHEST_QUALIFICATION_OPTIONS as readonly string[]).includes(highestQualification));
        setEditGroup(m.employeeCategory ? categoryGroupOf(m.employeeCategory as string) : "");
        setSavedCategory((m.employeeCategory as string) ?? "");
        setIsOfficeOnly(!!(m.officeOnly as { reason?: string } | undefined)?.reason);
        setForm({
          honorific: (m.honorific as string) ?? "",
          legalName: (m.legalName as string) ?? "",
          apaarFacultyId: (m.apaarFacultyId as string) ?? "",
          designation: (m.designation as Designation) ?? "",
          employeeCategory: (m.employeeCategory as EmployeeCategory) ?? "",
          status: (m.status as FacultyStatus) ?? "ACTIVE",
          resignedDate: toDateInputValue(m.resignedDate as never),
          retiredDate: toDateInputValue(m.retiredDate as never),
          retainershipDate: toDateInputValue(m.retainershipDate as never),
          highestQualification,
          specialization: (m.specialization as string) ?? "",
          joiningDate: toDateInputValue(m.joiningDate as never),
          aicteFacultyId: (m.aicteFacultyId as string) ?? "",
          email: (m.email as string) ?? "",
          mobileNo: (m.mobileNo as string) ?? "",
        });
        const history = (m.academicProfile as { promotionHistory?: unknown[] } | undefined)?.promotionHistory;
        setDesignationManaged(Array.isArray(history) && history.length > 0);
        setExtraPhones((m.additionalPhoneNumbers as { label?: string; number: string }[]) ?? []);
        setPhotoUrl((m.profilePhotoUrl as string) || undefined);
      })
      .catch(() => toast({ variant: "destructive", title: "Unable to load faculty record" }))
      .finally(() => setLoading(false));
  }, [facultyId, listHref, router]);

  useEffect(() => {
    fetch(`/api/college/teaching-assignments?facultyId=${encodeURIComponent(facultyId)}`)
      .then((r) => r.json() as Promise<{
        assignments: Array<{ id: string; courseId: string; courseName: string; year: number; sectionId: string; sectionName: string; subjectId: string; subjectName: string; subjectCode: string; hoursPerWeek: number; isPast?: boolean; assignmentAcademicYear?: string; assignmentSemester?: string; passPercentage?: number; studentFeedback?: number }>;
        timetableSlots: Array<{ id: string; assignmentId: string; day: StagedTeachingRow["slots"][number]["day"]; periodNumber: number }>;
      }>)
      .then((d) => {
        const rows: StagedTeachingRow[] = (d.assignments ?? []).map((a) => ({
          localId: a.id, id: a.id, courseId: a.courseId, courseName: a.courseName, year: a.year,
          sectionId: a.sectionId, sectionName: a.sectionName, subjectId: a.subjectId, subjectName: a.subjectName,
          subjectCode: a.subjectCode, hoursPerWeek: a.hoursPerWeek, subjectHoursPerWeek: a.hoursPerWeek,
          isPast: a.isPast, assignmentAcademicYear: a.assignmentAcademicYear, assignmentSemester: a.assignmentSemester,
          passPercentage: a.passPercentage, studentFeedback: a.studentFeedback,
          slots: (d.timetableSlots ?? []).filter((s) => s.assignmentId === a.id).map((s) => ({ localId: s.id, id: s.id, day: s.day, periodNumber: s.periodNumber })),
        }));
        setTeachingRows(rows);
        setOriginalTeachingRows(rows);
      })
      .catch(() => { /* non-critical */ });
  }, [facultyId]);

  function patchRecord(next: Partial<FacultyEditRecord>) {
    setRecord((r) => ({ ...r, ...next }));
  }

  // Mirrors [id]/[module]/edit/page.tsx's own handleSave exactly (same
  // validation, same diff-only-what-changed PATCH body, same teaching-load
  // sync path) - just parameterized by moduleKey and staying on this page
  // afterward (toast only) instead of navigating away, since every module is
  // already visible here in its own Accordion section.
  async function handleSaveModule(moduleKey: ProfileModuleKey) {
    if (moduleKey === "personal") {
      const missing = getMissingRequiredPersonalFields(record, FACULTY_REQUIRED_PERSONAL_FIELDS);
      if (missing.length > 0) {
        toast({ variant: "destructive", title: "Some required fields are missing", description: missing.join(", ") });
        return;
      }
    }
    if (moduleKey === "qualification") {
      const degreeErr = degreeTypeError(record.academicProfile);
      if (degreeErr) {
        toast({ variant: "destructive", title: "Some required fields are missing", description: degreeErr });
        return;
      }
    }
    setSavingModule(moduleKey);
    try {
      if (moduleKey === "teaching-load") {
        if (!samePreviousTeaching(previousRecords, originalPrevious)) {
          const prevError = await savePreviousTeachingAssignments(`/api/college/faculty/${facultyId}`, previousRecords, originalPrevious.map((r) => r.id), version);
          if (prevError) {
            toast({ variant: "destructive", title: "Previous teaching assignments not saved", description: prevError });
            return;
          }
          setOriginalPrevious(previousRecords);
        }
        const errors = await syncTeachingAssignments(facultyId, form.legalName, originalTeachingRows, teachingRows);
        if (errors.length > 0) {
          toast({ variant: "destructive", title: "Some teaching assignments failed to save", description: errors.join("; ") });
          return;
        }
        setOriginalTeachingRows(teachingRows);
      } else {
        const academicProfileChanges = diffAcademicProfile(originalAcademicProfile, record.academicProfile);
        if (moduleKey !== "personal" && isEmptyChanges(academicProfileChanges)) {
          toast({ variant: "success", title: "No changes to save" });
          return;
        }
        const body: Record<string, unknown> =
          moduleKey === "personal" ? personalPatchBody(record, { ratificationHistory: true }) : { academicProfileChanges };

        const res = await fetch(`/api/college/faculty/${facultyId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...body, expectedUpdatedAt: version.current }),
        });
        const saved = (await res.json().catch(() => ({}))) as { error?: string; updatedAt?: unknown; warnings?: string[] };
        if (!res.ok) throw new Error(saved.error);
        version.current = saved.updatedAt;
        setOriginalAcademicProfile(record.academicProfile);
      }
      toast({ variant: "success", title: "Saved" });
    } catch (err) {
      toast({ variant: "destructive", title: "Unable to save", description: err instanceof Error ? err.message || undefined : undefined });
    } finally {
      setSavingModule(null);
    }
  }

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/college/designations?category=FACULTY");
        const data = await res.json() as { items?: DesignationCatalogItem[] };
        setDesignationCatalog((data.items ?? []).filter((d) => d.isActive).map((d) => ({ name: d.name, employeeCategories: d.employeeCategories })));
      } catch {
        // Non-fatal - the picker just stays empty until the catalog loads.
      }
    })();
  }, []);
  const [honorificOptions, setHonorificOptions] = useState<string[]>([]);
  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/college/honorifics");
        const data = await res.json() as { items?: HonorificCatalogItem[] };
        setHonorificOptions((data.items ?? []).filter((h) => h.isActive).map((h) => h.name));
      } catch {
        // Non-fatal - the picker just stays empty until the catalog loads.
      }
    })();
  }, []);

  function set(patch: Partial<IdentityForm>) {
    setForm((f) => ({ ...f, ...patch }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    if (!form.legalName.trim()) {
      toast({ variant: "destructive", title: "Full Name (as per SSC) is required" });
      return;
    }
    if (!form.designation) {
      toast({ variant: "destructive", title: "Designation is required" });
      return;
    }
    if (!form.employeeCategory) {
      toast({ variant: "destructive", title: "Employee Category is required" });
      return;
    }
    const statusDateField = FACULTY_STATUS_DATE_FIELD[form.status];
    if (statusDateField && !form[statusDateField].trim()) {
      toast({ variant: "destructive", title: `${FACULTY_STATUS_DATE_LABELS[statusDateField]} is required` });
      return;
    }
    if (!form.highestQualification.trim()) {
      toast({ variant: "destructive", title: "Highest Qualification is required" });
      return;
    }
    if (!form.joiningDate) {
      toast({ variant: "destructive", title: "Date of Joining is required" });
      return;
    }
    if (!form.mobileNo.trim() || !PHONE_REGEX.test(form.mobileNo)) {
      toast({ variant: "destructive", title: "Mobile No must be exactly 10 digits, starting with 6, 7, 8 or 9" });
      return;
    }
    if (form.email.trim() && !EMAIL_REGEX.test(form.email.trim())) {
      toast({ variant: "destructive", title: "Enter a valid email address" });
      return;
    }
    if (form.apaarFacultyId.trim() && !APAAR_REGEX.test(form.apaarFacultyId.trim())) {
      toast({ variant: "destructive", title: "APAAR Faculty ID must be exactly 12 digits" });
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/college/faculty/${facultyId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          honorific: form.honorific,
          legalName: form.legalName.trim().toUpperCase(),
          apaarFacultyId: form.apaarFacultyId.trim(),
          designation: form.designation,
          employeeCategory: form.employeeCategory,
          status: form.status,
          ...(form.resignedDate ? { resignedDate: form.resignedDate } : {}),
          ...(form.retiredDate ? { retiredDate: form.retiredDate } : {}),
          ...(form.retainershipDate ? { retainershipDate: form.retainershipDate } : {}),
          highestQualification: form.highestQualification.trim(),
          specialization: form.specialization.trim(),
          joiningDate: form.joiningDate,
          aicteFacultyId: form.aicteFacultyId.trim(),
          email: form.email.trim(),
          mobileNo: form.mobileNo.trim(),
          additionalPhoneNumbers: extraPhones.filter((p) => p.number.trim()),
          ...(photoUrl !== undefined ? { profilePhotoUrl: photoUrl } : {}),
          expectedUpdatedAt: version.current,
        }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error ?? "Unable to save changes");
      }
      // Only present when this save made them RESIGNED/RETIRED in a college with
      // read-only faculty access on: what happened to the seats they held.
      const saved = (await res.json().catch(() => ({}))) as {
        warnings?: string[];
        seatVacate?: { vacated?: string[]; skipped?: { seat: string; reason: string }[]; failed?: { seat: string; error: string }[] };
      };
      toast({ variant: "success", title: "Faculty details updated" });
      if (saved.warnings?.length) {
        toast({ title: "Check the Mobile No", description: saved.warnings.join(" ") });
      }
      const sv = saved.seatVacate;
      if (sv?.vacated?.length) {
        toast({ variant: "success", title: "Seats vacated", description: `${sv.vacated.join(", ")} - assign a new holder in Role Assignments. They now have read-only access.` });
      }
      const unresolved = [...(sv?.skipped ?? []).map((s) => `${s.seat}: ${s.reason}`), ...(sv?.failed ?? []).map((f) => `${f.seat}: ${f.error}`)];
      if (unresolved.length > 0) {
        toast({ variant: "destructive", title: "Some seats still need attention", description: unresolved.join(" · ") });
      }
      router.push(detailHref);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to save changes" });
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <PageHeader title="Edit Identity & Employment" description="Loading…" />;
  }

  return (
    <WizardPage>
      <Button variant="ghost" size="sm" className="-mb-2 self-start" asChild>
        <Link href={detailHref}>
          <ArrowLeft className="h-4 w-4 mr-1" />
          Back to Faculty Details
        </Link>
      </Button>
      <WizardHero icon={UserPen} title="Edit Faculty Details" description={`Employee ID: ${employeeId}`} />

      {/* Same step bar as the Add Faculty wizard - click any tab to
          switch sections without leaving this page. Purely a display switch
          (no validation gate like the wizard's Next button), since editing
          doesn't need to happen in order. */}
      <WizardStepper steps={tabs} currentKey={activeTab} onSelect={(i) => setActiveTab(tabs[i].key)} />

      {activeTab === "core" ? (
      <form onSubmit={(e) => void handleSubmit(e)}>
        <Card className="shadow-xs border-border/80 overflow-hidden">
          <WizardStepHeader step={tabs[0]} />
          <CardContent className="p-5 sm:p-6 space-y-5">
            <p className="text-xs text-muted-foreground -mt-2">Employee ID, College Email and the login password cannot be changed here.</p>

            <div className="flex flex-col gap-5 pb-5 border-b sm:flex-row sm:items-start">
              <div className="flex shrink-0 flex-col items-center gap-2 sm:pt-6">
                <Label>Profile Photo</Label>
                <AvatarUploadField name={form.legalName || "?"} photoUrl={photoUrl} targetId={facultyId} onUploaded={setPhotoUrl} onDeleted={() => setPhotoUrl("")} />
              </div>
              <div className="grid flex-1 grid-cols-1 gap-4">
                <div className="space-y-2">
                  <Label>Employee ID</Label>
                  <Input value={employeeId} disabled />
                </div>
                <div className="flex gap-3">
                  <div className="space-y-2 w-28 shrink-0">
                    <Label>Honorific</Label>
                    <Select
                      value={form.honorific || NO_HONORIFIC}
                      onValueChange={(v) => set({ honorific: v === NO_HONORIFIC ? "" : v })}
                    >
                      <SelectTrigger><SelectValue placeholder="-" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NO_HONORIFIC}>None</SelectItem>
                        {honorificOptions.map((h) => <SelectItem key={h} value={h}>{h}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2 flex-1">
                    <Label>Full Name (as per SSC) *</Label>
                    <Input
                      value={form.legalName}
                      onChange={(e) => set({ legalName: e.target.value.toUpperCase() })}
                      placeholder="FULL NAME IN CAPITALS"
                      className="uppercase"
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label>APAAR Faculty ID</Label>
                  <Input
                    inputMode="numeric" maxLength={12}
                    value={form.apaarFacultyId}
                    onChange={(e) => set({ apaarFacultyId: e.target.value.replace(/\D/g, "").slice(0, 12) })}
                    placeholder="123456789012"
                  />
                  {!!form.apaarFacultyId && !APAAR_REGEX.test(form.apaarFacultyId) && (
                    <p className="text-xs text-destructive">Must be exactly 12 digits</p>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>College Email</Label>
                <Input value={collegeEmail} disabled />
                <p className="text-xs text-muted-foreground">This is their login username.</p>
              </div>
              <div className="space-y-2">
                <Label>Department</Label>
                <Input value={department || "-"} disabled />
              </div>
            </div>

            <div className="pt-2 pb-1 border-t">
              <p className="text-sm font-medium text-muted-foreground">Role Details</p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Employment Group *</Label>
                <Select
                  value={editGroup}
                  onValueChange={(v) => {
                    setEditGroup(v as FacultyGroup);
                    // A category of another group must be chosen again; the designation is kept.
                    if (!categoriesInGroup(v as FacultyGroup).includes(form.employeeCategory as EmployeeCategory)) set({ employeeCategory: "" });
                  }}
                >
                  <SelectTrigger><SelectValue placeholder="Select group" /></SelectTrigger>
                  <SelectContent>
                    {[...new Set([...employmentGroupsFor(role), ...(editGroup ? [editGroup] : [])])].map((g) => (
                      <SelectItem key={g} value={g}>{EMPLOYMENT_GROUP_LABELS[g]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {isOfficeOnly && (
                  <p className="text-xs text-muted-foreground">Office-Only: counted in the College group. Mark or unmark it under College Office › Faculty › Office-Only Faculty.</p>
                )}
              </div>
              <div className="space-y-2">
                <Label>Employee Category *</Label>
                <Select value={form.employeeCategory} disabled={!editGroup} onValueChange={(v) => set({ employeeCategory: v as EmployeeCategory })}>
                  <SelectTrigger><SelectValue placeholder={editGroup ? "Select employee category" : "Select Employment Group first"} /></SelectTrigger>
                  <SelectContent>
                    {(() => {
                      const allowed = new Set(employeeCategoriesFor(role).map(([k]) => k));
                      const inGroup = editGroup ? categoriesInGroup(editGroup).filter((k) => allowed.has(k)) : [];
                      // The saved category stays selectable, so an existing record is never forced to change.
                      const keys = savedCategory && editGroup === categoryGroupOf(savedCategory) && !inGroup.includes(savedCategory as EmployeeCategory)
                        ? [...inGroup, savedCategory as EmployeeCategory] : inGroup;
                      return keys.map((k) => <SelectItem key={k} value={k}>{EMPLOYEE_CATEGORY_LABELS[k] ?? k}</SelectItem>);
                    })()}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Designation *</Label>
                <Select value={form.designation} onValueChange={(v) => set({ designation: v as Designation })} disabled={designationManaged}>
                  <SelectTrigger><SelectValue placeholder="Select designation" /></SelectTrigger>
                  <SelectContent>
                    {designationsForCategory(designationCatalog, form.employeeCategory).map((d) => <SelectItem key={d.name} value={d.name}>{designationLabel(d.name)}</SelectItem>)}
                    {/* A saved designation that's no longer an active catalog entry (deactivated,
                        removed, or the catalog not loaded yet) must still show as selected rather
                        than a blank picker - the record keeps its value either way. */}
                    {/* A saved designation not meant for the chosen Employee Category stays selectable too: an existing
                        record is never forced to change (only Add Faculty follows the category). */}
                    {form.designation && !designationsForCategory(designationCatalog, form.employeeCategory).some((d) => d.name === form.designation) && (
                      <SelectItem value={form.designation}>
                        {designationLabel(form.designation)}
                        {designationCatalog.some((d) => d.name === form.designation) ? " (kept as saved)" : designationCatalog.length > 0 ? " (not in active list)" : ""}
                      </SelectItem>
                    )}
                  </SelectContent>
                </Select>
                {designationManaged && (
                  <p className="text-xs text-muted-foreground">Taken from this faculty member&apos;s promotion history. The College Office updates it under Promotion and Salary.</p>
                )}
              </div>
              <div className="space-y-2">
                <Label>Status *</Label>
                <Select value={form.status} onValueChange={(v) => set({ status: v as FacultyStatus })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {MANUALLY_SELECTABLE_FACULTY_STATUS_VALUES.map((s) => (
                      <SelectItem key={s} value={s}>{FACULTY_STATUS_LABELS[s]}</SelectItem>
                    ))}
                    {/* On Leave can no longer be picked manually (see its own
                        status option, set only by the Leave module) - but an
                        already on-leave record must still show and keep its
                        real value here rather than going blank. */}
                    {form.status === "ON_LEAVE" && (
                      <SelectItem value="ON_LEAVE">{FACULTY_STATUS_LABELS.ON_LEAVE}</SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>
              {/* Only Resigned/Retired/Retainership carry a date - see
                  FACULTY_STATUS_DATE_FIELD's own doc-comment in types/core.ts. */}
              {FACULTY_STATUS_DATE_FIELD[form.status] && (
                <div className="space-y-2">
                  <Label>{FACULTY_STATUS_DATE_LABELS[FACULTY_STATUS_DATE_FIELD[form.status]!]} *</Label>
                  <Input
                    type="date"
                    value={form[FACULTY_STATUS_DATE_FIELD[form.status]!]}
                    onChange={(e) => set({ [FACULTY_STATUS_DATE_FIELD[form.status]!]: e.target.value })}
                  />
                </div>
              )}
              <div className="space-y-2">
                <Label>Highest Qualification *</Label>
                <Select
                  value={qualIsOther ? OTHER_QUALIFICATION : (HIGHEST_QUALIFICATION_OPTIONS as readonly string[]).includes(form.highestQualification) ? form.highestQualification : ""}
                  onValueChange={(v) => {
                    const other = v === OTHER_QUALIFICATION;
                    setQualIsOther(other);
                    // Ph.D -> "Dr." in the Honorific box unless one is already chosen (lib/faculty/phdHonorific.ts)
                    const dr = honorificForPhd({ isPhd: v === "Ph.D", honorific: form.honorific }, honorificOptions);
                    set({ highestQualification: other ? "" : v, ...(dr ? { honorific: dr } : {}) });
                  }}
                >
                  <SelectTrigger><SelectValue placeholder="Select qualification" /></SelectTrigger>
                  <SelectContent>
                    {HIGHEST_QUALIFICATION_OPTIONS.map((q) => <SelectItem key={q} value={q}>{q}</SelectItem>)}
                    <SelectItem value={OTHER_QUALIFICATION}>Others</SelectItem>
                  </SelectContent>
                </Select>
                {qualIsOther && (
                  <Input value={form.highestQualification} onChange={(e) => set({ highestQualification: e.target.value })} placeholder="B.Ed, MCA" />
                )}
              </div>
              <div className="space-y-2">
                <Label>Specialization</Label>
                <Input value={form.specialization} onChange={(e) => set({ specialization: e.target.value })} placeholder="Machine Learning, VLSI" />
              </div>
            </div>

            <div className="pt-2 pb-1 border-t">
              <p className="text-sm font-medium text-muted-foreground">Employment Details</p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Date of Joining *</Label>
                <Input type="date" value={form.joiningDate} onChange={(e) => set({ joiningDate: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label>AICTE Faculty ID</Label>
                <Input value={form.aicteFacultyId} onChange={(e) => set({ aicteFacultyId: e.target.value })} placeholder="AICTE Faculty ID" />
              </div>
            </div>

            <div className="pt-2 pb-1 border-t">
              <p className="text-sm font-medium text-muted-foreground">Contact Details</p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Personal Email</Label>
                <Input type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} placeholder="faculty@example.com" />
                {!!form.email.trim() && !EMAIL_REGEX.test(form.email.trim()) && (
                  <p className="text-xs text-destructive">Enter a valid email address.</p>
                )}
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>Mobile No *</Label>
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="h-auto whitespace-nowrap p-0 text-xs"
                    onClick={() => setExtraPhones((p) => [...p, { label: "", number: "" }])}
                  >
                    + Add Number
                  </Button>
                </div>
                <Input
                  type="tel" inputMode="numeric" autoComplete="off" maxLength={10}
                  value={form.mobileNo}
                  onChange={(e) => set({ mobileNo: e.target.value.replace(/\D/g, "").slice(0, 10) })}
                  placeholder="9876543210"
                />
                {!!form.mobileNo && !PHONE_REGEX.test(form.mobileNo) && (
                  <p className="text-xs text-destructive">Must be 10 digits, starting with 6, 7, 8 or 9.</p>
                )}
              </div>
            </div>

            {extraPhones.length > 0 && (
              <div className="space-y-3">
                {extraPhones.map((item, i) => (
                  <div key={i} className="flex items-start gap-2">
                    <div className="flex-1 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <TextInput
                        label="Label (optional)"
                        value={item.label}
                        onChange={(v) => setExtraPhones((prev) => prev.map((p, idx) => (idx === i ? { ...p, label: v } : p)))}
                        placeholder="Personal, WhatsApp, or a name"
                      />
                      <TextInput
                        label="Mobile Number"
                        type="tel"
                        value={item.number}
                        onChange={(v) => setExtraPhones((prev) => prev.map((p, idx) => (idx === i ? { ...p, number: v } : p)))}
                        placeholder="9876543210"
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="mt-7"
                      onClick={() => setExtraPhones((prev) => prev.filter((_, idx) => idx !== i))}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-destructive" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end mt-6 pt-4 border-t">
          <Button type="button" variant="outline" onClick={() => router.push(detailHref)}>Cancel</Button>
          <Button type="submit" loading={saving}>Save Changes</Button>
        </div>
      </form>
      ) : (
        // Every other tab shares this same shape: the matching module editor
        // plus its own Save, independent of every other tab (and of Identity
        // & Employment's own submit above) - switching tabs never loses
        // unsaved edits on another one, each is saved on its own. Clicking a
        // View tile's own "Edit" still opens this same section on its own
        // dedicated page ([id]/[module]/edit) - both paths reach every field.
        <Card className="shadow-xs border-border/80 overflow-hidden">
          <WizardStepHeader step={tabs.find((t) => t.key === activeTab) ?? tabs[0]} />
          <CardContent className="p-5 sm:p-6 space-y-5">
            <FacultyProfileModuleEditor
              moduleKey={activeTab as ProfileModuleKey}
              record={record}
              onChange={patchRecord}
              facultyId={facultyId}
              teachingRows={teachingRows}
              onTeachingRowsChange={setTeachingRows}
              previousTeachingRecords={previousRecords}
              onPreviousTeachingRecordsChange={setPreviousRecords}
              department={department}
              collegeType={collegeType}
              requiredPersonalFields={FACULTY_REQUIRED_PERSONAL_FIELDS}
              hideLegalName
              ratificationHistory
            />
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end pt-4 border-t">
              <Button type="button" variant="outline" onClick={() => router.push(detailHref)}>Cancel</Button>
              <Button
                onClick={() => void handleSaveModule(activeTab as ProfileModuleKey)}
                loading={savingModule === activeTab}
              >
                Save Changes
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </WizardPage>
  );
}
