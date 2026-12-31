"use client";

import { useOwnerRoleLabel } from "@/hooks/useOwnerRoleLabel";
import { Suspense, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EditableFields, useEditGate } from "@/components/shared/EditableFields";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { formatDate, stripLeadingZeros } from "@/lib/utils";
import Link from "next/link";
import { ArrowRight, Clock } from "lucide-react";
import { HiringTermsSettingsCard } from "@/components/hiring/HiringTermsSettingsCard";
import { AcademicYearSettingsCard } from "@/components/academics/AcademicYearSettingsCard";
import { FinancialYearSettingsCard } from "@/components/academics/FinancialYearSettingsCard";
import { DesignationCatalogCard } from "@/components/academics/DesignationCatalogCard";
import { HonorificsCatalogCard } from "@/components/academics/HonorificsCatalogCard";
import { LeaveApprovalRoutingCard } from "@/components/leave/LeaveApprovalRoutingCard";
import { LeavePostRoutingCard } from "@/components/leave/LeavePostRoutingCard";
import { LeaveVacationStaffCard } from "@/components/leave/LeaveVacationStaffCard";
import { LeaveTypeRulesCard } from "@/components/leave/LeaveTypeRulesCard";
import { AttendanceNotPostedSettingsCard } from "@/components/attendance/AttendanceNotPostedSettingsCard";
import { AttendanceTimingsCard } from "@/components/attendance/AttendanceTimingsCard";
import { AttendancePostingCard } from "@/components/attendance/AttendancePostingCard";
import { CounsellingPeriodsSwitchCard } from "@/components/counselling/CounsellingPeriodsSwitchCard";
import { VisitorPassSettingsCard } from "@/components/visitorPasses/SettingsCards";
import { WhatsappMessagesCard } from "@/components/whatsapp/WhatsappMessagesCard";
import { TimetableSignatureSettingsCard } from "@/components/timetable/TimetableSignatureSettingsCard";
import { DisplayNameSettingsCard } from "@/components/faculty/DisplayNameSettingsCard";
import { CollegeLogoSettingsCard } from "@/components/college/CollegeLogoSettingsCard";
import { StudentDataVisibilityCard } from "@/components/students/StudentDataVisibilityCard";
import type { FacultyNorms } from "@/types/core";
import { subjectBlockKey } from "@/lib/timetable/subjectBlockSize";

interface CollegeInfo {
  name: string;
  phone: string;
  email: string;
  address: string;
}

const TABS = [
  ["general", "General"],
  ["attendance", "Attendance"],
  ["timetable", "Timetable"],
  ["leave", "Leave"],
  ["staff", "Faculty & Staff"],
  ["modules", "Messaging & Passes"],
] as const;
type Tab = (typeof TABS)[number][0];

// The three cards on this page that save to api/college/settings/general.
type Section = "rules" | "norms" | "joining";

export default function PrincipalSettingsPage() {
  return (
    <Suspense>
      <SettingsTabs />
    </Suspense>
  );
}

function SettingsTabs() {
  const who = useOwnerRoleLabel();
  const router = useRouter();
  const pathname = usePathname();
  const asked = useSearchParams().get("tab");
  const tab: Tab = TABS.find(([k]) => k === asked)?.[0] ?? "general";
  // A tab loads its cards the first time it is opened, then stays mounted so unsaved edits are kept.
  const [visited, setVisited] = useState<Set<Tab>>(() => new Set([tab]));
  if (!visited.has(tab)) setVisited(new Set(visited).add(tab));
  const show = (next: Tab) => router.replace(`${pathname}?tab=${next}`, { scroll: false });
  const [collegeInfo, setCollegeInfo] = useState<CollegeInfo | null>(null);
  const [settings, setSettings] = useState<FacultyNorms | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [savingSection, setSavingSection] = useState<Section | null>(null);

  const [studentFacultyRatio, setStudentFacultyRatio] = useState("15");
  const [teachingHoursPerWeek, setTeachingHoursPerWeek] = useState("16");
  const [defaultMinFacultyPerDept, setDefaultMinFacultyPerDept] = useState("3");
  const [newJoiningYears, setNewJoiningYears] = useState("1");
  const [maxTheoryPeriodsPerWeek, setMaxTheoryPeriodsPerWeek] = useState("4");
  const [maxPracticalPeriodsPerWeek, setMaxPracticalPeriodsPerWeek] = useState("6");

  // Per-subject overrides: key -> slots, plus the subject catalog for the search picker.
  const [subjectSlots, setSubjectSlots] = useState<Record<string, number>>({});
  const [subjectOptions, setSubjectOptions] = useState<Record<string, string>>({}); // key -> label
  const [subjectQuery, setSubjectQuery] = useState("");
  const [subjectPickerOpen, setSubjectPickerOpen] = useState(false);

  const [depts, setDepts] = useState<{ id: string; name: string; parentDepartmentId?: string }[]>([]);
  const [subjectDepts, setSubjectDepts] = useState<Record<string, string[]>>({}); // key -> department ids
  // Picking a department shows its subjects straight away: focusing the search
  // box opens the list, and its blur handler closes it again.
  const openSubjectList = () => document.getElementById("subj-search")?.focus();
  const [deptFilter, setDeptFilter] = useState("");
  const [subDeptFilter, setSubDeptFilter] = useState("");

  useEffect(() => {
    // Each lookup fails on its own - a dept/course error must not empty the subject search.
    const json = <T,>(url: string) =>
      fetch(url)
        .then((r) => (r.ok ? (r.json() as Promise<T>) : ({} as T)))
        .catch(() => ({} as T));
    Promise.all([
      json<{ subjects?: { name?: string; code?: string; courseId?: string; department?: string; departmentId?: string }[] }>("/api/college/subjects"),
      json<{ departments?: { id: string; name: string; parentDepartmentId?: string }[] }>("/api/college/departments"),
      json<{ courses?: { id: string; departmentId: string; mergedCourseIds?: string[] }[] }>("/api/college/courses"),
    ])
      .then(async ([{ subjects }, { departments }, { courses }]) => {
        // A sub-department's subjects hang off its PARENT's course, so only the
        // semester assignments (which carry the real departmentId) can tell them apart.
        const courseIds = Array.from(new Set((courses ?? []).flatMap((c) => [c.id, ...(c.mergedCourseIds ?? [])])));
        const assigned = await Promise.all(
          courseIds.map((id) =>
            json<{ assignments?: { subjectCode?: string; subjectName?: string; departmentId?: string }[] }>(
              `/api/college/subject-semester-assignments?courseId=${encodeURIComponent(id)}`,
            ),
          ),
        );
        const deptList = departments ?? [];
        const courseDept = new Map<string, string>();
        for (const c of courses ?? []) for (const id of [c.id, ...(c.mergedCourseIds ?? [])]) courseDept.set(id, c.departmentId);
        const deptByName = new Map(deptList.map((d) => [d.name, d.id]));
        const opts: Record<string, string> = {};
        const sd: Record<string, string[]> = {};
        for (const s of subjects ?? []) {
          const key = subjectBlockKey(s);
          if (!key) continue;
          if (!opts[key]) opts[key] = s.code ? `${s.name ?? s.code} (${s.code})` : (s.name ?? key);
          const d = s.departmentId ?? (s.courseId ? courseDept.get(s.courseId) : undefined) ?? (s.department ? deptByName.get(s.department) : undefined);
          if (d) (sd[key] ??= []).includes(d) || sd[key].push(d);
        }
        for (const { assignments } of assigned) {
          for (const a of assignments ?? []) {
            const key = subjectBlockKey({ code: a.subjectCode, name: a.subjectName });
            if (key && a.departmentId && !(sd[key] ??= []).includes(a.departmentId)) sd[key].push(a.departmentId);
          }
        }
        setDepts(deptList);
        setSubjectDepts(sd);
        setSubjectOptions(opts);
      })
      .catch(() => undefined); // picker just stays empty
  }, []);

  useEffect(() => {
    Promise.all([
      fetch("/api/college/info").then((r) => r.json() as Promise<CollegeInfo>),
      fetch("/api/college/settings/general").then((r) => r.json() as Promise<{ settings: FacultyNorms }>),
    ])
      .then(([info, { settings: s }]) => {
        setCollegeInfo(info);
        setSettings(s);
        setStudentFacultyRatio(String(s.studentFacultyRatio ?? 15));
        setTeachingHoursPerWeek(String(s.teachingHoursPerWeek ?? 16));
        setDefaultMinFacultyPerDept(String(s.defaultMinFacultyPerDept ?? 3));
        setNewJoiningYears(String(s.newJoiningYears ?? 1));
        setMaxTheoryPeriodsPerWeek(String(s.maxTheoryPeriodsPerWeek ?? 4));
        setMaxPracticalPeriodsPerWeek(String(s.maxPracticalPeriodsPerWeek ?? 6));
        setSubjectSlots(s.subjectBlockSizes ?? {});
      })
      .catch(() => toast({ variant: "destructive", title: "Unable to load settings" }))
      .finally(() => setIsLoading(false));
  }, []);

  const rulesGate = useEditGate({ maxTheoryPeriodsPerWeek, maxPracticalPeriodsPerWeek, subjectSlots }, (v) => {
    setMaxTheoryPeriodsPerWeek(v.maxTheoryPeriodsPerWeek);
    setMaxPracticalPeriodsPerWeek(v.maxPracticalPeriodsPerWeek);
    setSubjectSlots(v.subjectSlots);
    setSubjectQuery("");
  });
  const normsGate = useEditGate({ studentFacultyRatio, teachingHoursPerWeek, defaultMinFacultyPerDept }, (v) => {
    setStudentFacultyRatio(v.studentFacultyRatio);
    setTeachingHoursPerWeek(v.teachingHoursPerWeek);
    setDefaultMinFacultyPerDept(v.defaultMinFacultyPerDept);
  });
  const joiningGate = useEditGate(newJoiningYears, setNewJoiningYears);
  const gates = { rules: rulesGate, norms: normsGate, joining: joiningGate };

  // Each card sends only its own fields, so saving one never stores another card's unsaved edits.
  async function handleSave(section: Section) {
    const sfr = Number(studentFacultyRatio);
    const thw = Number(teachingHoursPerWeek);
    const dmf = Number(defaultMinFacultyPerDept);
    const njy = Number(newJoiningYears);
    const mtp = Number(maxTheoryPeriodsPerWeek);
    const mpp = Number(maxPracticalPeriodsPerWeek);

    const values: Partial<FacultyNorms> =
      section === "rules" ? { maxTheoryPeriodsPerWeek: mtp, maxPracticalPeriodsPerWeek: mpp, subjectBlockSizes: subjectSlots }
      : section === "norms" ? { studentFacultyRatio: sfr, teachingHoursPerWeek: thw, defaultMinFacultyPerDept: dmf }
      : { newJoiningYears: njy };
    const valid =
      section === "rules" ? mtp >= 1 && mpp >= 1
      : section === "norms" ? sfr >= 1 && thw >= 1 && dmf >= 1
      : njy >= 0;
    if (!valid) {
      toast({ variant: "destructive", title: "Enter valid numbers." });
      return;
    }

    setSavingSection(section);
    try {
      const res = await fetch("/api/college/settings/general", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      if (!res.ok) throw new Error();
      gates[section].done();
      toast({ variant: "success", title: "Settings saved." });
    } catch {
      toast({ variant: "destructive", title: "Unable to save the settings." });
    } finally {
      setSavingSection(null);
    }
  }

  if (isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Settings" description="Loading settings..." />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-44 bg-muted animate-pulse rounded-lg" />
          ))}
        </div>
      </div>
    );
  }

  const editProps = (section: Section) => ({
    gate: gates[section],
    onSave: () => void handleSave(section),
    saving: savingSection === section,
    canEdit: settings !== null,
    note: settings?.updatedAt ? `Last saved ${formatDate(settings.updatedAt)} by ${settings.updatedByName ?? who}` : "",
  });
  return (
    <div className="@container space-y-6">
      <PageHeader title="Settings" description="Choose a section to view or change its settings." />

      <div className="flex gap-1 overflow-x-auto overflow-y-hidden border-b" role="tablist" aria-label="Settings sections">
        {TABS.map(([key, label]) => (
          <button
            key={key} role="tab" aria-selected={tab === key} type="button" onClick={() => show(key)}
            className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${tab === key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {visited.has("general") && (
        <div role="tabpanel" hidden={tab !== "general"} className="space-y-6">
          <div className="grid grid-cols-1 items-start gap-6 @5xl:grid-cols-2">
            <div className="min-w-0 space-y-6">
              <CollegeLogoSettingsCard />

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">College Information</CardTitle>
                  <CardDescription>Managed by the Super Admin; shown here for reference.</CardDescription>
                </CardHeader>
                <CardContent className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <p className="text-xs text-muted-foreground">Name</p>
                    <p className="text-sm font-medium">{collegeInfo?.name || "-"}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Contact Email</p>
                    <p className="text-sm font-medium">{collegeInfo?.email || "-"}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Contact Phone</p>
                    <p className="text-sm font-medium">{collegeInfo?.phone || "-"}</p>
                  </div>
                  <div className="sm:col-span-2">
                    <p className="text-xs text-muted-foreground">Address</p>
                    <p className="text-sm font-medium">{collegeInfo?.address || "-"}</p>
                  </div>
                </CardContent>
              </Card>
            </div>
            <div className="min-w-0 space-y-6">
              <AcademicYearSettingsCard />

              <FinancialYearSettingsCard />

              <DisplayNameSettingsCard />
            </div>
          </div>
          <StudentDataVisibilityCard />
        </div>
      )}

      {visited.has("attendance") && (
        <div role="tabpanel" hidden={tab !== "attendance"} className="space-y-6">
          <div className="grid grid-cols-1 items-start gap-6 @5xl:grid-cols-2">
            <div className="min-w-0 space-y-6">
              <AttendanceTimingsCard />
            </div>
            <div className="min-w-0 space-y-6">
              <AttendancePostingCard />

              <AttendanceNotPostedSettingsCard />
            </div>
          </div>
        </div>
      )}

      {visited.has("timetable") && (
        <div role="tabpanel" hidden={tab !== "timetable"} className="space-y-6">
          <div className="grid grid-cols-1 items-start gap-6 @5xl:grid-cols-2">
            <div className="min-w-0 space-y-6">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Clock className="h-4 w-4 text-primary" />
                    Timetable Period Rules & Continuous Slots
                  </CardTitle>
                  <CardDescription>Set the weekly limits and the number of consecutive periods for theory and practical subjects. When a subject is placed on the timetable, these consecutive periods are allocated automatically (for example, three periods for a lab). Other subject types (tutorial, seminar, project and others) have no limit.</CardDescription>
                </CardHeader>
                <CardContent>
                  <EditableFields {...editProps("rules")}>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="mtp">Theory Max / Week</Label>
                      <Input
                        id="mtp"
                        type="number"
                        min={1}
                        max={40}
                        value={maxTheoryPeriodsPerWeek}
                        onChange={(e) => setMaxTheoryPeriodsPerWeek(stripLeadingZeros(e.target.value))}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="mpp">Practical Max / Week</Label>
                      <Input
                        id="mpp"
                        type="number"
                        min={1}
                        max={40}
                        value={maxPracticalPeriodsPerWeek}
                        onChange={(e) => setMaxPracticalPeriodsPerWeek(stripLeadingZeros(e.target.value))}
                      />
                    </div>
                  </div>

                  <div className="space-y-2 pt-2 border-t">
                    <Label htmlFor="subj-search">Custom consecutive periods for a specific subject</Label>
                    <div data-edit-only className="grid grid-cols-2 gap-2">
                      <select
                        aria-label="Filter by department"
                        className="h-9 rounded-md border bg-background px-2 text-sm"
                        value={deptFilter}
                        onChange={(e) => { setDeptFilter(e.target.value); setSubDeptFilter(""); openSubjectList(); }}
                      >
                        <option value="">All Departments</option>
                        {depts.filter((d) => !d.parentDepartmentId).map((d) => (
                          <option key={d.id} value={d.id}>{d.name}</option>
                        ))}
                      </select>
                      <select
                        aria-label="Filter by sub-department"
                        className="h-9 rounded-md border bg-background px-2 text-sm"
                        value={subDeptFilter}
                        disabled={!deptFilter}
                        onChange={(e) => { setSubDeptFilter(e.target.value); openSubjectList(); }}
                      >
                        <option value="">All Sub-Departments</option>
                        {depts.filter((d) => d.parentDepartmentId === deptFilter).map((d) => (
                          <option key={d.id} value={d.id}>{d.name}</option>
                        ))}
                      </select>
                    </div>
                    <div data-edit-only className="relative">
                      <Input
                        id="subj-search"
                        placeholder="Search subject by name or code..."
                        autoComplete="off"
                        value={subjectQuery}
                        onChange={(e) => { setSubjectQuery(e.target.value); setSubjectPickerOpen(true); }}
                        onFocus={() => setSubjectPickerOpen(true)}
                        onBlur={() => setTimeout(() => setSubjectPickerOpen(false), 150)}
                      />
                      {subjectPickerOpen && (
                        <ul className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-md border bg-popover shadow-md">
                          {Object.keys(subjectOptions).length === 0 && (
                            <li className="px-3 py-2 text-sm text-muted-foreground">No subjects loaded</li>
                          )}
                          {Object.entries(subjectOptions)
                            .filter(([k, label]) => {
                              if (k in subjectSlots || !label.toLowerCase().includes(subjectQuery.trim().toLowerCase())) return false;
                              if (!deptFilter) return true;
                              // Department alone = itself + its sub-departments; a sub-department = just that one.
                              const allowed = subDeptFilter
                                ? [subDeptFilter]
                                : [deptFilter, ...depts.filter((d) => d.parentDepartmentId === deptFilter).map((d) => d.id)];
                              return (subjectDepts[k] ?? []).some((d) => allowed.includes(d));
                            })
                            .slice(0, 50)
                            .map(([k, label]) => (
                              <li key={k}>
                                <button
                                  type="button"
                                  className="w-full px-3 py-2 text-left text-sm hover:bg-muted"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => {
                                    setSubjectSlots((p) => ({ ...p, [k]: 2 }));
                                    setSubjectQuery("");
                                    setSubjectPickerOpen(false);
                                  }}
                                >
                                  {label}
                                </button>
                              </li>
                            ))}
                        </ul>
                      )}
                    </div>
                    {Object.entries(subjectSlots).map(([k, n]) => (
                      <div key={k} className="flex items-center gap-3 rounded-md border px-3 py-2">
                        <span className="flex-1 text-sm">{subjectOptions[k] ?? k}</span>
                        <Input
                          type="number"
                          min={1}
                          max={10}
                          className="w-20"
                          value={n}
                          onChange={(e) => setSubjectSlots((p) => ({ ...p, [k]: Number(e.target.value) }))}
                        />
                        <span className="text-xs text-muted-foreground">slots</span>
                        <Button data-edit-only
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setSubjectSlots((p) => Object.fromEntries(Object.entries(p).filter(([x]) => x !== k)))}
                        >
                          Remove
                        </Button>
                      </div>
                    ))}
                    <p className="text-[11px] text-muted-foreground">Overrides the Theory / Practical value above for that subject only. Save to apply.</p>
                  </div>

                  <div className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">Rule:</span> A subject takes 1 slot when placed on the timetable grid, unless you set custom continuous slots for it above.
                  </div>
                  </EditableFields>
                </CardContent>
              </Card>

              <CounsellingPeriodsSwitchCard />
            </div>
            <div className="min-w-0 space-y-6">
              <TimetableSignatureSettingsCard />

              <TimetableSignatureSettingsCard
                apiPath="/api/college/settings/teaching-load-signatures"
                title="Teaching Load Signature Authority"
                printsOn="Teaching Load downloads"
                noun="Teaching Load downloads"
              />
            </div>
          </div>
        </div>
      )}

      {visited.has("leave") && (
        <div role="tabpanel" hidden={tab !== "leave"} className="space-y-6">
          <div className="grid grid-cols-1 items-start gap-6 @5xl:grid-cols-2">
            <div className="min-w-0 space-y-6">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">New Joining Period</CardTitle>
                  <CardDescription>A newly joined employee moves to their vacation or non-vacation leave category after this many years of service.</CardDescription>
                </CardHeader>
                <CardContent>
                  <EditableFields {...editProps("joining")}>
                  <div className="space-y-2 max-w-xs">
                    <Label htmlFor="njy">Years of Service</Label>
                    <Input
                      id="njy"
                      type="number"
                      min={0}
                      max={10}
                      value={newJoiningYears}
                      onChange={(e) => setNewJoiningYears(stripLeadingZeros(e.target.value))}
                      className="w-24"
                    />
                  </div>
                  </EditableFields>
                </CardContent>
              </Card>

              <LeaveVacationStaffCard />
            </div>
            <div className="min-w-0 space-y-6">
              <LeaveApprovalRoutingCard />
              <LeavePostRoutingCard />
            </div>
          </div>

          <LeaveTypeRulesCard />
        </div>
      )}

      {visited.has("staff") && (
        <div role="tabpanel" hidden={tab !== "staff"} className="space-y-6">
          <div className="grid grid-cols-1 items-start gap-6 @5xl:grid-cols-2">
            <div className="min-w-0 space-y-6">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Faculty Norms</CardTitle>
                  <CardDescription>Core ratios used to validate vacancy requests for your college.</CardDescription>
                </CardHeader>
                <CardContent>
                  <EditableFields {...editProps("norms")} className="grid gap-4 space-y-0 sm:grid-cols-3">
                  <div className="space-y-2">
                    <Label htmlFor="sfr">Student : Faculty Ratio</Label>
                    <div className="flex items-center gap-2">
                      <Input
                        id="sfr"
                        type="number"
                        min={1}
                        max={100}
                        value={studentFacultyRatio}
                        onChange={(e) => setStudentFacultyRatio(stripLeadingZeros(e.target.value))}
                        className="w-20"
                      />
                      <span className="text-xs text-muted-foreground">: 1</span>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="thw">Teaching Hours / Wk</Label>
                    <Input
                      id="thw"
                      type="number"
                      min={1}
                      max={40}
                      value={teachingHoursPerWeek}
                      onChange={(e) => setTeachingHoursPerWeek(stripLeadingZeros(e.target.value))}
                      className="w-20"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="dmf">Minimum Faculty per Department</Label>
                    <Input
                      id="dmf"
                      type="number"
                      min={1}
                      max={50}
                      value={defaultMinFacultyPerDept}
                      onChange={(e) => setDefaultMinFacultyPerDept(stripLeadingZeros(e.target.value))}
                      className="w-20"
                    />
                  </div>
                  </EditableFields>
                </CardContent>
              </Card>

              <DesignationCatalogCard category="FACULTY" />

              <HiringTermsSettingsCard />
            </div>
            <div className="min-w-0 space-y-6">
              <DesignationCatalogCard category="TECHNICAL" />

              <DesignationCatalogCard category="NON_TECHNICAL" />

              <HonorificsCatalogCard />
            </div>
          </div>
        </div>
      )}

      {visited.has("modules") && (
        <div role="tabpanel" hidden={tab !== "modules"} className="space-y-6">
          <WhatsappMessagesCard />

          <div className="grid grid-cols-1 items-start gap-6 @5xl:grid-cols-2">
            <div className="min-w-0 space-y-6">
              <VisitorPassSettingsCard />
            </div>
            <div className="min-w-0 space-y-6">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Student Permissions</CardTitle>
                  <CardDescription>Who approves permission requests, for each department and type.</CardDescription>
                </CardHeader>
                <CardContent>
                  <Button asChild variant="outline">
                    <Link href="/principal/student-permissions">Open routing and requests <ArrowRight className="ml-1.5 h-4 w-4" /></Link>
                  </Button>
                </CardContent>
              </Card>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
