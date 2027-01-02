"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { Trash2, UsersRound, User, UserPlus, CheckCircle2 } from "lucide-react";
import { WizardPage, WizardHero, WizardStepper, WizardStepHeader, WizardFooter, type ChromeStep } from "@/components/shared/WizardChrome";
import { PageHeader } from "@/components/shared/PageHeader";
import { EmptyState } from "@/components/shared/EmptyState";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { designationAllowsCategory, designationsForCategory } from "@/lib/designations/categoryMap";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AvatarUploadField } from "@/components/shared/AvatarUploadField";
import { TextInput } from "@/components/shared/ProfileFieldPrimitives";
import { getMissingRequiredPersonalFields, SUPPORTING_STAFF_REQUIRED_PERSONAL_FIELDS } from "@/components/shared/PersonalDetailsFields";
import { SupportingStaffModuleEditor, type SupportingStaffEditRecord } from "@/components/supportingStaff/SupportingStaffModuleEditor";
import { getSupportingStaffProfileModules } from "@/lib/supportingStaff/profileModules";
import { useCollegeType } from "@/hooks/useCollegeType";
import { toast } from "@/hooks/useToast";
import { hasSupportingStaffSplit } from "@/lib/designations/config";
import { PHONE_REGEX, EMAIL_REGEX, APAAR_REGEX } from "@/lib/validations";
import { STAFF_CATEGORY_LABELS, STAFF_EMPLOYEE_CATEGORY_LABELS } from "@/types";
import type { DesignationCatalogItem, SupportingStaffCategory } from "@/types";
import { useMyDepartments } from "@/hooks/useMyDepartments";
import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { facultyDepartmentOptions, type FacultyDepartmentLike } from "@/lib/departments/facultyDepartmentOptions";

const schema = z.object({
  // Optional: staff sign in with their Mobile No (unique across all staff); Employee ID / College Email only if they have one.
  employeeId: z.string().optional().or(z.literal("")),
  apaarFacultyId: z.string().regex(APAAR_REGEX, "APAAR Faculty ID must be exactly 12 digits").optional().or(z.literal("")),
  email: z.string().regex(EMAIL_REGEX, "Invalid email address").optional().or(z.literal("")),
  collegeEmail: z.string().regex(EMAIL_REGEX, "Invalid email address").optional().or(z.literal("")),
  password: z.string().min(8, "Password must be at least 8 characters"),
  mobileNo: z.string().min(1, "Mobile No is required").regex(PHONE_REGEX, "Mobile No must be exactly 10 digits, starting with 6, 7, 8 or 9"),
  designation: z.string().optional(),
  highestQualification: z.string().min(1, "Highest Qualification is required"),
  joiningDate: z.string().min(1, "Joining date is required"),
  employeeCategory: z.string().min(1, "Employee Category is required"),
});

type FormData = z.infer<typeof schema>;

type WizardStepKey = "core" | "personal" | "qualifications" | "responsibilities" | "training" | "achievements" | "others" | "review";

interface WizardStep extends ChromeStep {
  key: WizardStepKey;
}

// Department is not asked here - the API defaults a new staff
// record to the HOD's own department automatically, same as Add Faculty.
// Steps beyond "core" reuse SupportingStaffModuleEditor, the same per-module
// field renderer the View/Edit hub uses (SUPPORTING_STAFF_MODULES) - so the
// wizard's modules match what Edit later shows, 1:1.
export default function NewHodSupportingStaffPage() {
  const router = useRouter();
  const { collegeType, loading: collegeTypeLoading } = useCollegeType();
  const [record, setRecord] = useState<SupportingStaffEditRecord>({});
  const [extraPhones, setExtraPhones] = useState<{ label?: string; number: string }[]>([]);
  const [photoUrl, setPhotoUrl] = useState<string | undefined>(undefined);
  const [tempPhotoId] = useState(() => crypto.randomUUID());
  const [stepIndex, setStepIndex] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors },
  } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: { designation: "", password: "", employeeCategory: "" },
  });
  const [erroredSteps, setErroredSteps] = useState<Set<WizardStepKey>>(new Set());

  const designation = watch("designation");
  const [staffCategory, setStaffCategory] = useState<SupportingStaffCategory>("TECHNICAL");
  const employeeCategory = watch("employeeCategory");
  // The catalog's designations for the department, with the Employee Categories each is meant for (empty = both).
  const [designationItems, setDesignationItems] = useState<{ name: string; employeeCategories?: string[] }[]>([]);
  const [designationsLoaded, setDesignationsLoaded] = useState(false);
  // Employment Group (Department, for staff an HOD adds) -> Employee Category -> Designation: the list follows the category.
  const designationOptions = designationsForCategory(designationItems, employeeCategory).map((d) => d.name);

  // The department the staff member is filed under: the HOD's own department or one of its sub-departments.
  // Sent explicitly - the server can't guess it for an HOD of several departments.
  const ownDepartments = useMyDepartments();
  const [allDepartments, setAllDepartments] = useState<(FacultyDepartmentLike & { isActive?: boolean })[]>([]);
  useEffect(() => {
    fetchDepartments()
      .then((r) => r.json() as Promise<{ departments?: (FacultyDepartmentLike & { isActive?: boolean })[] }>)
      .then((d) => setAllDepartments((d.departments ?? []).filter((dep) => dep.isActive !== false)))
      .catch(() => {});
  }, []);
  const departmentOptions = useMemo(() => {
    const opts = facultyDepartmentOptions(allDepartments, ownDepartments).map((d) => d.name);
    return opts.length ? opts : ownDepartments;
  }, [allDepartments, ownDepartments]);
  const [pickedDepartment, setPickedDepartment] = useState("");
  const department = pickedDepartment || (departmentOptions.length === 1 ? departmentOptions[0] : "");

  // Only the designations open to the chosen department (a designation can be limited to departments in Settings).
  useEffect(() => {
    // No department yet = nothing to offer (never the whole catalog).
    if (!department) {
      setDesignationItems([]);
      setDesignationsLoaded(false);
      if (designation) setValue("designation", "");
      return;
    }
    void (async () => {
      try {
        const res = await fetch(`/api/college/designations?category=${staffCategory}&department=${encodeURIComponent(department)}`);
        const data = await res.json() as { items?: DesignationCatalogItem[] };
        const active = (data.items ?? []).filter((d) => d.isActive);
        const names = active.map((d) => d.name);
        setDesignationItems(active.map((d) => ({ name: d.name, employeeCategories: d.employeeCategories })));
        setDesignationsLoaded(true);
        if (designation && !names.includes(designation)) setValue("designation", "");
      } catch {
        // Non-fatal - the picker just stays empty until the admin's catalog loads.
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [department, staffCategory]);

  const steps: WizardStep[] = useMemo(() => [
    { key: "core", label: "Identity & Employment", icon: User, description: "Official ID, login credentials, designation and employment details." },
    ...getSupportingStaffProfileModules().map((m) => ({ key: m.key as WizardStepKey, label: m.label, icon: m.icon })),
    { key: "review", label: "Review & Submit", icon: CheckCircle2, description: "Verify all details before adding them to the institutional register." },
  ], []);

  const step = steps[stepIndex];

  // All required fields live on the "core" step; deferred to submit time so
  // steps can be navigated freely (see onInvalid).
  const FIELD_LABELS: Record<string, string> = {
    employeeId: "Employee ID", collegeEmail: "College Email",
    password: "Login Password", mobileNo: "Mobile No", designation: "Designation",
    highestQualification: "Highest Qualification", joiningDate: "Date of Joining",
    employeeCategory: "Employee Category",
    legalName: "Full Name (as per SSC)",
  };

  function goNext() {
    setStepIndex((i) => Math.min(i + 1, steps.length - 1));
  }

  function goBack() {
    setStepIndex((i) => Math.max(i - 1, 0));
  }

  function onInvalid(errs: typeof errors) {
    setErroredSteps(new Set<WizardStepKey>(["core"]));
    setStepIndex(steps.findIndex((s) => s.key === "core"));
    const missing = Object.keys(errs).map((f) => FIELD_LABELS[f] ?? f).join(", ");
    toast({ variant: "destructive", title: "Some required fields are missing", description: `Identity & Employment: ${missing}` });
  }

  const onSubmit = async (data: FormData) => {
    // Full Name (as per SSC) lives in `record` (shared with the "personal"
    // step's state) but is rendered on the "core" step (right after Employee
    // ID, matching Faculty's own field order) - not zod-validated, so it's
    // checked here, same pattern as hod/faculty/new/page.tsx, and routes back
    // to "core" (not "personal", where the input no longer visually is).
    if (!record.legalName?.trim()) {
      setErroredSteps(new Set<WizardStepKey>(["core"]));
      setStepIndex(steps.findIndex((s) => s.key === "core"));
      toast({ variant: "destructive", title: "Some required fields are missing", description: "Identity & Employment: Full Name (as per SSC)" });
      return;
    }
    // Remaining Personal Details isn't zod-validated (SupportingStaffModuleEditor's
    // "personal" step is plain React state) - checked here instead, same
    // pattern as Add Faculty's equivalent check.
    const missingPersonal = getMissingRequiredPersonalFields(record, SUPPORTING_STAFF_REQUIRED_PERSONAL_FIELDS);
    if (missingPersonal.length > 0) {
      setErroredSteps(new Set<WizardStepKey>(["personal"]));
      setStepIndex(steps.findIndex((s) => s.key === "personal"));
      toast({ variant: "destructive", title: "Some required fields are missing", description: `Personal Details: ${missingPersonal.join(", ")}` });
      return;
    }
    if (!department) {
      setErroredSteps(new Set<WizardStepKey>(["core"]));
      setStepIndex(steps.findIndex((s) => s.key === "core"));
      toast({ variant: "destructive", title: "Some required fields are missing", description: "Identity & Employment: Department" });
      return;
    }
    if (staffCategory === "TECHNICAL" && !data.designation) {
      setErroredSteps(new Set<WizardStepKey>(["core"]));
      setStepIndex(steps.findIndex((s) => s.key === "core"));
      toast({ variant: "destructive", title: "Some required fields are missing", description: "Identity & Employment: Designation" });
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/college/supporting-staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...data,
          staffCategory,
          ...record,
          department,
          additionalPhoneNumbers: extraPhones.filter((p) => p.number.trim()),
          supportingStaffProfile: record.supportingStaffProfile ?? {},
          ...(photoUrl ? { profilePhotoUrl: photoUrl } : {}),
        }),
      });
      const json = await res.json() as { id?: string; error?: string };

      if (res.status === 409) {
        toast({ variant: "destructive", title: "Already exists", description: json.error?.includes("email") && data.collegeEmail ? `${json.error} (${data.collegeEmail})` : json.error });
        return;
      }
      if (!res.ok) {
        toast({ variant: "destructive", title: "Unable to add staff member", description: json.error });
        return;
      }

      toast({ variant: "success", title: "Supporting Staff added", description: `${record.legalName || "The staff member"} has been added.` });
      router.push("/hod/supporting-staff");
    } catch {
      toast({ variant: "destructive", title: "Network error", description: "Try again." });
    } finally {
      setSubmitting(false);
    }
  };

  if (!collegeTypeLoading && !hasSupportingStaffSplit(collegeType)) {
    return (
      <div className="space-y-6">
        <PageHeader title="Add Supporting Staff" description="Managed centrally by the Principal for your college." />
        <Card>
          <CardContent className="py-16">
            <EmptyState
              title="Managed by Principal"
              description="Supporting Staff for your college type is managed centrally by Principal, not per-department."
              icon={<UsersRound className="h-8 w-8" />}
            />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!collegeTypeLoading && staffCategory === "TECHNICAL" && designationsLoaded && designationItems.length === 0 && departmentOptions.length <= 1) {
    return (
      <div className="space-y-6">
        <PageHeader title="Add Supporting Staff" description="No designations have been added yet." />
        <Card>
          <CardContent className="py-16">
            <EmptyState
              title="No Technical Staff designations yet"
              description="Add at least one designation under Settings > Designations before adding staff."
              icon={<UsersRound className="h-8 w-8" />}
            />
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <WizardPage>
      <WizardHero
        icon={UserPlus}
        title="Add Supporting Staff"
        description="Add a technical staff member to your department."
        badge={`Step ${stepIndex + 1} of ${steps.length}`}
      />
      <WizardStepper steps={steps} currentKey={step.key} onSelect={setStepIndex} errored={erroredSteps} completedBefore={stepIndex} />

      <form onSubmit={handleSubmit(onSubmit, onInvalid)}>
        <Card className="shadow-xs border-border/80 overflow-hidden">
          <WizardStepHeader step={step} />
          <CardContent className="p-5 sm:p-6 space-y-5">
            {step.key === "core" && (
              <>
                <div className="flex flex-col gap-5 pb-5 border-b sm:flex-row sm:items-start">
                  <div className="flex shrink-0 flex-col items-center gap-2 sm:pt-6">
                    <Label>Profile Photo</Label>
                    <AvatarUploadField name={record.legalName || "?"} photoUrl={photoUrl} targetId={tempPhotoId} onUploaded={setPhotoUrl} onDeleted={() => setPhotoUrl(undefined)} />
                  </div>
                  <div className="grid flex-1 grid-cols-1 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="employeeId">Employee ID</Label>
                      <Input id="employeeId" {...register("employeeId")} placeholder="EMP-001" />
                      {errors.employeeId && <p className="text-sm text-destructive">{errors.employeeId.message}</p>}
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="legalName">Full Name (as per SSC) *</Label>
                      <Input
                        id="legalName"
                        value={record.legalName ?? ""}
                        onChange={(e) => setRecord((r) => ({ ...r, legalName: e.target.value.toUpperCase() }))}
                        placeholder="FULL NAME IN CAPITALS"
                        className="uppercase"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="apaarFacultyId">APAAR Faculty ID</Label>
                      <Input
                        id="apaarFacultyId" inputMode="numeric" maxLength={12}
                        {...register("apaarFacultyId")}
                        onChange={(e) => {
                          e.target.value = e.target.value.replace(/\D/g, "").slice(0, 12);
                          void register("apaarFacultyId").onChange(e);
                        }}
                        placeholder="123456789012"
                      />
                      {errors.apaarFacultyId && <p className="text-sm text-destructive">{errors.apaarFacultyId.message}</p>}
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="collegeEmail">College Email</Label>
                  <Input id="collegeEmail" type="email" autoComplete="off" {...register("collegeEmail")} placeholder="name@example.com" />
                  {errors.collegeEmail && <p className="text-sm text-destructive">{errors.collegeEmail.message}</p>}
                  <p className="text-xs text-muted-foreground">Optional. If given, they can also sign in with it. It can&apos;t be added later once the login exists.</p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="password">Login Password *</Label>
                  <Input id="password" type="password" autoComplete="new-password" {...register("password")} placeholder="Min 8 characters" />
                  {errors.password && <p className="text-sm text-destructive">{errors.password.message}</p>}
                  <p className="text-xs text-muted-foreground">Share this with the staff member so they can sign in. They sign in with their Mobile No (or Employee ID, if they have one).</p>
                </div>

                <div className="pt-2 pb-1 border-t">
                  <p className="text-sm font-medium text-muted-foreground">Role Details</p>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-2 sm:col-span-2">
                    <Label>Department *</Label>
                    <Select value={department} onValueChange={setPickedDepartment}>
                      <SelectTrigger><SelectValue placeholder="Select department" /></SelectTrigger>
                      <SelectContent>
                        {departmentOptions.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">Your department or one of its sub-departments.</p>
                  </div>
                  <div className="space-y-2">
                    <Label>Staff Category</Label>
                    <Select value={staffCategory} onValueChange={(v) => { setStaffCategory(v as SupportingStaffCategory); setValue("designation", ""); }}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {Object.entries(STAFF_CATEGORY_LABELS).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Employment Group</Label>
                    <Input value="Department" disabled readOnly aria-label="Employment Group" />
                    <p className="text-xs text-muted-foreground">Staff an HOD adds belong to the Department group.</p>
                  </div>
                  <div className="space-y-2">
                    <Label>Employee Category *</Label>
                    <Select
                      value={employeeCategory}
                      onValueChange={(v) => {
                        setValue("employeeCategory", v, { shouldValidate: true });
                        // A designation not meant for this category is cleared (a new record).
                        const picked = designationItems.find((d) => d.name === designation);
                        if (picked && !designationAllowsCategory(picked.employeeCategories, v)) setValue("designation", "");
                      }}
                    >
                      <SelectTrigger><SelectValue placeholder="Select employee category" /></SelectTrigger>
                      <SelectContent>
                        {Object.entries(STAFF_EMPLOYEE_CATEGORY_LABELS).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    {errors.employeeCategory && <p className="text-sm text-destructive">{errors.employeeCategory.message}</p>}
                  </div>
                  <div className="space-y-2">
                    <Label>Designation *</Label>
                    <Select value={designation} onValueChange={(v) => setValue("designation", v)} disabled={!department}>
                      <SelectTrigger><SelectValue placeholder={department ? "Select designation" : "Select a department first"} /></SelectTrigger>
                      <SelectContent>
                        {designationOptions.map((v) => <SelectItem key={v} value={v}>{v}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    {department && designationsLoaded && designationItems.length === 0 && (
                      <p className="text-xs text-muted-foreground">No designations are assigned to this department yet - the Principal assigns them under Settings &gt; Designations.</p>
                    )}
                    {errors.designation && <p className="text-sm text-destructive">{errors.designation.message}</p>}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="highestQualification">Highest Qualification *</Label>
                    <Input id="highestQualification" {...register("highestQualification")} placeholder="Diploma, B.Com, ITI" />
                    {errors.highestQualification && <p className="text-sm text-destructive">{errors.highestQualification.message}</p>}
                  </div>
                </div>

                <div className="pt-2 pb-1 border-t">
                  <p className="text-sm font-medium text-muted-foreground">Employment Details</p>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="joiningDate">Date of Joining *</Label>
                    <Input id="joiningDate" type="date" {...register("joiningDate")} />
                    {errors.joiningDate && <p className="text-sm text-destructive">{errors.joiningDate.message}</p>}
                    <p className="text-xs text-muted-foreground">Total years of experience is calculated from this date.</p>
                  </div>
                </div>

                <div className="pt-2 pb-1 border-t">
                  <p className="text-sm font-medium text-muted-foreground">Contact Details</p>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="email">Personal Email</Label>
                    <Input id="email" type="email" {...register("email")} placeholder="staff@example.com" />
                    {errors.email && <p className="text-sm text-destructive">{errors.email.message}</p>}
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="mobileNo">Mobile No * <span className="font-normal text-muted-foreground">(sign-in username)</span></Label>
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
                      id="mobileNo" type="tel" inputMode="numeric" autoComplete="off" maxLength={10}
                      {...register("mobileNo")}
                      onChange={(e) => {
                        e.target.value = e.target.value.replace(/\D/g, "").slice(0, 10);
                        void register("mobileNo").onChange(e);
                      }}
                      placeholder="9876543210"
                    />
                    {errors.mobileNo && <p className="text-sm text-destructive">{errors.mobileNo.message}</p>}
                    <p className="text-xs text-muted-foreground">They sign in with this number. It must not belong to any other staff member.</p>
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
                            value={item.number}
                            onChange={(v) => setExtraPhones((prev) => prev.map((p, idx) => (idx === i ? { ...p, number: v } : p)))}
                            placeholder="+91 98765 43210"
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
              </>
            )}

            {step.key !== "core" && step.key !== "review" && (
              <SupportingStaffModuleEditor
                moduleKey={step.key}
                record={record}
                onChange={(patch) => setRecord((r) => ({ ...r, ...patch }))}
                collegeType={collegeType}
              />
            )}

            {step.key === "review" && (
              <p className="text-sm text-muted-foreground">
                Review the steps above using Back, then submit to create <strong>{record.legalName || "this staff member"}</strong>&apos;s account and record.
              </p>
            )}
          </CardContent>
        </Card>

        <WizardFooter
          stepIndex={stepIndex}
          total={steps.length}
          isLast={step.key === "review"}
          submitting={submitting}
          submitLabel="Add Staff Member"
          onBack={() => (stepIndex === 0 ? router.back() : goBack())}
          onNext={goNext}
        />
      </form>
    </WizardPage>
  );
}
