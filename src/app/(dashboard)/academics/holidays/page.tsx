"use client";

import { useCollegeViewOnly } from "@/hooks/useCollegeViewOnly";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { holidaysBaseFor } from "@/lib/college/holidaysBase";
import { Plus, Trash2, CalendarDays, Pencil, Sun, CalendarCheck, Check, Upload } from "lucide-react";
import { PrincipalHolidaysTabs } from "@/components/holidays/PrincipalHolidaysTabs";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { EmptyState } from "@/components/shared/EmptyState";
import { toast } from "@/hooks/useToast";
import { formatDate, toDate, toDateInputValue } from "@/lib/utils";
import { holidayScopeLabel } from "@/lib/college/holidayScope";
import { academicSessionLabel, currentAcademicStartYear, recentAcademicSessions } from "@/lib/college/academicSession";
import { WORKING_DAY_ELIGIBLE_ROLES } from "@/lib/attendance/workingDays";
import { nextSundayAfter, suggestBridgeDays } from "@/lib/college/holidayCalendar";
import { istDateKey } from "@/lib/attendance/istTime";
import { HOLIDAY_TYPE_LABELS, HOLIDAY_AUDIENCE_LABELS, HOLIDAY_CATEGORY_LABELS, HOLIDAY_KIND_LABELS, SEM_BREAK_LABELS, ROLE_LABELS } from "@/types";
import type { Holiday, HolidayAudience, HolidayCategory, HolidayKind, HolidayType, SemBreak, SemBreakKind, SummerHoliday, UserRole, WorkingDayOverride } from "@/types";

const HOLIDAY_TYPES: HolidayType[] = ["NATIONAL", "REGIONAL", "COLLEGE", "RESTRICTED", "FESTIVAL", "PUBLIC"];
const HOLIDAY_AUDIENCES: HolidayAudience[] = ["BOTH", "STUDENTS"];
const HOLIDAY_CATEGORIES: HolidayCategory[] = ["REGULAR", "BRIDGE", "CLASS_SUSPENDED"];
const SEM_BREAK_KINDS: SemBreakKind[] = ["WINTER", "SUMMER"];
const DAY_NAMES: Record<string, string> = {
  MON: "Monday", TUE: "Tuesday", WED: "Wednesday", THU: "Thursday", FRI: "Friday", SAT: "Saturday",
};
const CATEGORY_HINT: Record<HolidayCategory, string> = {
  REGULAR: "The yearly list. Everyone gets the day off.",
  BRIDGE: "A day between two holidays, so people get a long break. Everyone gets it off. Making it up on a Sunday is optional.",
  CLASS_SUSPENDED: "Classes suspended at short notice (a death, bandh, cyclone, flood ...).",
};
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const ALL_SENTINEL = "__all__"; // sentinel: Radix Select items can't use an empty string value

function emptyForm() {
  return {
    date: "", name: "", type: "COLLEGE" as HolidayType, appliesTo: "BOTH" as HolidayAudience,
    category: "REGULAR" as HolidayCategory, holidayKind: "GENERAL" as HolidayKind, hostelersOutingAllowed: false,
    offerCompensatory: false, compensatoryDateKey: "", compensatoryFollowsDay: "",
    years: [] as number[], departments: [] as string[],
  };
}

const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII"];

function emptySemBreakForm(academicYear: string) {
  return { academicYear, kind: "WINTER" as SemBreakKind, fromDate: "", toDate: "", hostelersOutingAllowed: false };
}

function emptySummerForm(academicYear: string) {
  return { academicYear, fromDate: "", toDate: "" };
}

function emptyWorkingDayForm() {
  return { date: "", reason: "", roles: [] as UserRole[], isHalfDay: false, halfDaySession: "FN" as "FN" | "AN" };
}

// Session start year out of a "YYYY-YY" label, for sorting newest-first -
// plain string sort would put "2029-30" before "2024-25" but also before
// "2030-31" wrongly once double-digit-suffix years show up.
function sessionStartYear(label: string): number {
  return Number(label.slice(0, 4)) || 0;
}

// Academic Calendar Holidays - maintained by Academics, feeds the "Holidays"
// column on the Leave History Report (see LeaveHistoryReport.tsx), which
// used to just show "-" since nothing ever populated this collection.
export default function AcademicsHolidaysPage() {
  const holidaysBase = holidaysBaseFor(usePathname());
  // The College Office reads the Principal's Academic Calendar (lib/auth/officeView.ts): nothing to add, edit or delete.
  const viewOnly = useCollegeViewOnly() && holidaysBase.startsWith("/principal");
  const inPrincipal = holidaysBase.startsWith("/principal");
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(emptyForm());
  const [isSaving, setIsSaving] = useState(false);
  const [editing, setEditing] = useState<Holiday | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Holiday | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Working Day overrides - flips a normally-off Sunday into a working day
  // for specific roles (e.g. only the Principal coming in for an inspection).
  // Separate collection/list from the Holidays above since it targets roles
  // rather than everyone - see types/attendance.ts's WorkingDayOverride.
  const [workingDays, setWorkingDays] = useState<WorkingDayOverride[]>([]);
  const [isLoadingWorkingDays, setIsLoadingWorkingDays] = useState(true);
  const [workingDayOpen, setWorkingDayOpen] = useState(false);
  const [workingDayForm, setWorkingDayForm] = useState(emptyWorkingDayForm());
  const [isSavingWorkingDay, setIsSavingWorkingDay] = useState(false);
  const [workingDayDeleteTarget, setWorkingDayDeleteTarget] = useState<WorkingDayOverride | null>(null);
  const [isDeletingWorkingDay, setIsDeletingWorkingDay] = useState(false);
  // Defaults to "All Years" so every holiday (imported ones of any session included) is listed in one table;
  // the year / month / General-Special pickers narrow it down once Load is pressed.
  const [selectedAcademicYear, setSelectedAcademicYear] = useState(ALL_SENTINEL);
  const [selectedMonth, setSelectedMonth] = useState(""); // "" = all months
  const [selectedKind, setSelectedKind] = useState<HolidayKind | "">(""); // "" = both
  const [applied, setApplied] = useState({ year: ALL_SENTINEL, month: "", kind: "" as HolidayKind | "" });
  // Branches and years a holiday can be limited to (lib/college/holidayScope.ts): the college's active departments
  // and the years they teach - never an assumed 1-4.
  const [branchOptions, setBranchOptions] = useState<{ name: string; years: number[] }[]>([]);
  useEffect(() => {
    fetch("/api/college/departments")
      .then((r) => (r.ok ? r.json() : { departments: [] }))
      .then((d: { departments?: { name?: string; isActive?: boolean; assignedYears?: number[] }[] }) =>
        setBranchOptions((d.departments ?? [])
          .filter((x) => x.isActive !== false && x.name?.trim())
          .map((x) => ({ name: x.name!.trim(), years: x.assignedYears ?? [] }))))
      .catch(() => {});
  }, []);
  const yearOptions = useMemo(
    () => [...new Set([...branchOptions.flatMap((b) => b.years), ...form.years])].sort((a, b) => a - b),
    [branchOptions, form.years]
  );

  // Summer Vacation - one continuous from/to break period per academic year,
  // distinct from the single-date holidays above (see SummerHoliday in
  // src/types). Shown as a banner across every role's own Leave module
  // starting the day before it begins (see SummerHolidayBanner.tsx) - not
  // filtered by the Month picker above since it's a range, not a single date.
  const [summerHolidays, setSummerHolidays] = useState<SummerHoliday[]>([]);
  const [isSummerLoading, setIsSummerLoading] = useState(true);
  const [summerOpen, setSummerOpen] = useState(false);
  const [summerForm, setSummerForm] = useState(emptySummerForm(academicSessionLabel(currentAcademicStartYear())));
  const [isSummerSaving, setIsSummerSaving] = useState(false);
  const [summerDeleteTarget, setSummerDeleteTarget] = useState<SummerHoliday | null>(null);
  const [isSummerDeleting, setIsSummerDeleting] = useState(false);

  // Sem Breaks - students-only winter/summer break ranges (faculty keep
  // working). Several per year, one per kind.
  const [semBreaks, setSemBreaks] = useState<SemBreak[]>([]);
  const [isSemBreaksLoading, setIsSemBreaksLoading] = useState(true);
  const [semBreakOpen, setSemBreakOpen] = useState(false);
  const [semBreakForm, setSemBreakForm] = useState(emptySemBreakForm(academicSessionLabel(currentAcademicStartYear())));
  const [isSemBreakSaving, setIsSemBreakSaving] = useState(false);
  const [semBreakDeleteTarget, setSemBreakDeleteTarget] = useState<SemBreak | null>(null);
  const [isSemBreakDeleting, setIsSemBreakDeleting] = useState(false);

  // recentAcademicSessions() only covers ~4 sessions around now - merge in
  // whatever years actually show up in the data (older imported holidays,
  // say) so the picker never hides real history.
  const academicYearOptions = useMemo(() => {
    const years = new Set([...recentAcademicSessions(), ...holidays.map((h) => h.academicYear)]);
    return Array.from(years).sort((a, b) => sessionStartYear(b) - sessionStartYear(a));
  }, [holidays]);

  const filteredHolidays = useMemo(
    () => holidays.filter((h) => {
      if (applied.year !== ALL_SENTINEL && h.academicYear !== applied.year) return false;
      if (applied.month) {
        const d = toDate(h.date);
        if (!d || d.getMonth() + 1 !== Number(applied.month)) return false;
      }
      if (applied.kind && (h.holidayKind ?? "GENERAL") !== applied.kind) return false;
      return true;
    }),
    [holidays, applied]
  );

  function load() {
    setIsLoading(true);
    fetch("/api/college/holidays")
      .then((r) => r.json() as Promise<{ holidays: Holiday[] }>)
      .then((d) => setHolidays(d.holidays ?? []))
      .catch(() => toast({ variant: "destructive", title: "Unable to load holidays" }))
      .finally(() => setIsLoading(false));
  }

  function loadSummerHolidays() {
    setIsSummerLoading(true);
    fetch("/api/college/summer-holidays")
      .then((r) => r.json() as Promise<{ summerHolidays: SummerHoliday[] }>)
      .then((d) => setSummerHolidays(d.summerHolidays ?? []))
      .catch(() => toast({ variant: "destructive", title: "Unable to load summer holidays" }))
      .finally(() => setIsSummerLoading(false));
  }

  function loadSemBreaks() {
    setIsSemBreaksLoading(true);
    fetch("/api/college/sem-breaks")
      .then((r) => r.json() as Promise<{ semBreaks: SemBreak[] }>)
      .then((d) => setSemBreaks(d.semBreaks ?? []))
      .catch(() => toast({ variant: "destructive", title: "Unable to load sem breaks" }))
      .finally(() => setIsSemBreaksLoading(false));
  }

  useEffect(() => {
    // Wrapped so load()'s setState calls aren't reachable synchronously from
    // the effect body (react-hooks/set-state-in-effect).
    void (async () => { load(); loadSummerHolidays(); loadSemBreaks(); })();
  }, []);

  // Working days between two declared holidays that aren't holidays themselves
  // yet (Mon + Wed -> Tue) - offered as one-click bridge holidays.
  const bridgeSuggestions = useMemo(() => {
    const today = istDateKey();
    const keys = holidays
      .filter((h) => (h.appliesTo ?? "BOTH") === "BOTH")
      .map((h) => toDateInputValue(h.date))
      .filter(Boolean);
    return suggestBridgeDays(keys, ["MON", "TUE", "WED", "THU", "FRI", "SAT"]).filter((k) => k >= today);
  }, [holidays]);

  function loadWorkingDays() {
    setIsLoadingWorkingDays(true);
    fetch("/api/college/working-days")
      .then((r) => r.json() as Promise<{ workingDays: WorkingDayOverride[] }>)
      .then((d) => setWorkingDays(d.workingDays ?? []))
      .catch(() => toast({ variant: "destructive", title: "Unable to load working days" }))
      .finally(() => setIsLoadingWorkingDays(false));
  }

  useEffect(() => {
    void (async () => { loadWorkingDays(); })();
  }, []);

  function toggleWorkingDayRole(role: UserRole) {
    setWorkingDayForm((f) => ({
      ...f,
      roles: f.roles.includes(role) ? f.roles.filter((r) => r !== role) : [...f.roles, role],
    }));
  }

  async function handleAddWorkingDay() {
    if (!workingDayForm.date || !workingDayForm.reason.trim() || workingDayForm.roles.length === 0) {
      toast({ variant: "destructive", title: "Date, reason and at least one role are required" });
      return;
    }
    setIsSavingWorkingDay(true);
    try {
      const res = await fetch("/api/college/working-days", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: workingDayForm.date,
          reason: workingDayForm.reason.trim(),
          roles: workingDayForm.roles,
          isHalfDay: workingDayForm.isHalfDay,
          halfDaySession: workingDayForm.isHalfDay ? workingDayForm.halfDaySession : undefined,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to add working day");
      toast({ variant: "success", title: "Working day added" });
      setWorkingDayOpen(false);
      setWorkingDayForm(emptyWorkingDayForm());
      loadWorkingDays();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to add working day" });
    } finally {
      setIsSavingWorkingDay(false);
    }
  }

  async function handleDeleteWorkingDay() {
    if (!workingDayDeleteTarget) return;
    setIsDeletingWorkingDay(true);
    try {
      const res = await fetch(`/api/college/working-days/${workingDayDeleteTarget.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: "Working day removed" });
      setWorkingDayDeleteTarget(null);
      loadWorkingDays();
    } catch {
      toast({ variant: "destructive", title: "Unable to remove working day" });
    } finally {
      setIsDeletingWorkingDay(false);
    }
  }

  function openEdit(h: Holiday) {
    setEditing(h);
    setForm({
      date: toDateInputValue(h.date), name: h.name, type: h.type, appliesTo: h.appliesTo ?? "BOTH",
      category: h.category ?? "REGULAR", holidayKind: h.holidayKind ?? "GENERAL", hostelersOutingAllowed: h.hostelersOutingAllowed ?? false,
      offerCompensatory: false, compensatoryDateKey: "", compensatoryFollowsDay: "",
      years: h.years ?? [], departments: h.departments ?? [],
    });
    setOpen(true);
  }

  async function handleAdd() {
    if (!form.date || !form.name.trim()) {
      toast({ variant: "destructive", title: "Date and name are required" });
      return;
    }
    if (form.category === "BRIDGE" && form.offerCompensatory && !form.compensatoryDateKey) {
      toast({ variant: "destructive", title: "Pick the Sunday it is shifted to" });
      return;
    }
    setIsSaving(true);
    try {
      const res = await fetch(editing ? `/api/college/holidays/${editing.id}` : "/api/college/holidays", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editing ? {
          date: form.date,
          name: form.name.trim(),
          type: form.category === "REGULAR" ? form.type : undefined,
          appliesTo: form.category === "BRIDGE" ? undefined : form.appliesTo,
          holidayKind: form.holidayKind,
          hostelersOutingAllowed: form.hostelersOutingAllowed,
          ...(form.category === "BRIDGE" ? {} : { years: form.years, departments: form.departments }),
        } : {
          date: form.date,
          name: form.name.trim(),
          type: form.type,
          appliesTo: form.category === "REGULAR" || form.category === "CLASS_SUSPENDED" ? form.appliesTo : undefined,
          category: form.category,
          holidayKind: form.holidayKind,
          hostelersOutingAllowed: form.hostelersOutingAllowed,
          compensatoryDateKey: form.category === "BRIDGE" && form.offerCompensatory ? form.compensatoryDateKey : undefined,
          compensatoryFollowsDay: form.category === "BRIDGE" && form.offerCompensatory && form.compensatoryFollowsDay ? form.compensatoryFollowsDay : undefined,
          ...(form.category === "BRIDGE" ? {} : { years: form.years, departments: form.departments }),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? (editing ? "Unable to update holiday" : "Unable to add holiday"));
      toast({ variant: "success", title: editing ? "Holiday updated" : "Holiday added" });
      setOpen(false);
      setEditing(null);
      setForm(emptyForm());
      load();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to add holiday" });
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      const res = await fetch(`/api/college/holidays/${deleteTarget.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: "Holiday removed" });
      setDeleteTarget(null);
      load();
    } catch {
      toast({ variant: "destructive", title: "Unable to remove holiday" });
    } finally {
      setIsDeleting(false);
    }
  }

  async function handleSaveSemBreak() {
    if (!semBreakForm.academicYear || !semBreakForm.fromDate || !semBreakForm.toDate) {
      toast({ variant: "destructive", title: "Academic year, from date and to date are all required" });
      return;
    }
    if (semBreakForm.toDate < semBreakForm.fromDate) {
      toast({ variant: "destructive", title: "To date cannot be before from date" });
      return;
    }
    setIsSemBreakSaving(true);
    try {
      const res = await fetch("/api/college/sem-breaks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(semBreakForm),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to save sem break");
      toast({ variant: "success", title: "Semester break saved." });
      setSemBreakOpen(false);
      loadSemBreaks();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to save sem break" });
    } finally {
      setIsSemBreakSaving(false);
    }
  }

  async function handleDeleteSemBreak() {
    if (!semBreakDeleteTarget) return;
    setIsSemBreakDeleting(true);
    try {
      const res = await fetch(`/api/college/sem-breaks/${semBreakDeleteTarget.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: "Semester break removed." });
      setSemBreakDeleteTarget(null);
      loadSemBreaks();
    } catch {
      toast({ variant: "destructive", title: "Unable to remove sem break" });
    } finally {
      setIsSemBreakDeleting(false);
    }
  }

  function startBridge(dateKey: string) {
    setForm({
      ...emptyForm(),
      date: dateKey,
      category: "BRIDGE",
      name: "Compensatory holiday",
      offerCompensatory: false,
      compensatoryDateKey: nextSundayAfter(dateKey),
    });
    setOpen(true);
  }

  function openSummerDialog(existing?: SummerHoliday) {
    setSummerForm(
      existing
        ? { academicYear: existing.academicYear, fromDate: toDateInputValue(existing.fromDate), toDate: toDateInputValue(existing.toDate) }
        : emptySummerForm(academicSessionLabel(currentAcademicStartYear()))
    );
    setSummerOpen(true);
  }

  async function handleSaveSummerHoliday() {
    if (!summerForm.academicYear || !summerForm.fromDate || !summerForm.toDate) {
      toast({ variant: "destructive", title: "Academic year, from date and to date are all required" });
      return;
    }
    if (summerForm.toDate < summerForm.fromDate) {
      toast({ variant: "destructive", title: "To date cannot be before from date" });
      return;
    }
    setIsSummerSaving(true);
    try {
      const res = await fetch("/api/college/summer-holidays", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(summerForm),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to save summer holidays");
      toast({ variant: "success", title: "Summer holidays saved" });
      setSummerOpen(false);
      loadSummerHolidays();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to save summer holidays" });
    } finally {
      setIsSummerSaving(false);
    }
  }

  async function handleDeleteSummerHoliday() {
    if (!summerDeleteTarget) return;
    setIsSummerDeleting(true);
    try {
      const res = await fetch(`/api/college/summer-holidays/${summerDeleteTarget.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: "Summer holidays removed" });
      setSummerDeleteTarget(null);
      loadSummerHolidays();
    } catch {
      toast({ variant: "destructive", title: "Unable to remove summer holidays" });
    } finally {
      setIsSummerDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      {inPrincipal && <PrincipalHolidaysTabs active="holidays" />}
      <PageHeader
        title={inPrincipal ? "Academic Calendar" : "List of Holidays"}
        description="Holidays included in the Leave History Report."
        actions={viewOnly ? undefined :
          <div className="flex items-center gap-2">
            <Button variant="outline" asChild>
              <Link href={`${holidaysBase}/import`}><Upload className="h-4 w-4 mr-2" />Import</Link>
            </Button>
            <Button onClick={() => setOpen(true)}>
              <Plus className="h-4 w-4 mr-2" />Add Holiday
            </Button>
          </div>
        }
      />

      <Card>
        <CardContent className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <p className="text-sm font-medium flex items-center gap-1.5">
                <Sun className="h-4 w-4 text-muted-foreground" />
                Summer Vacation
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">One summer break per academic year. A notice appears on everyone&apos;s Leave page from the day before it starts.</p>
            </div>
            {!viewOnly && <Button variant="outline" size="sm" onClick={() => openSummerDialog()}>
              <Plus className="h-3.5 w-3.5 mr-1.5" />Set Summer Vacation
            </Button>}
          </div>
          {isSummerLoading ? (
            <div className="h-10 bg-muted animate-pulse rounded-lg" />
          ) : summerHolidays.length === 0 ? (
            <p className="text-xs text-muted-foreground">No summer holidays have been set for any academic year.</p>
          ) : (
            <div className="space-y-2">
              {summerHolidays.map((s) => (
                <div key={s.id} className="flex items-center justify-between gap-3 rounded-lg border p-3 flex-wrap">
                  <div className="text-sm">
                    <span className="font-medium">{s.academicYear}</span>
                    <span className="text-muted-foreground"> &middot; {formatDate(s.fromDate)} &ndash; {formatDate(s.toDate)}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    {!viewOnly && <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => openSummerDialog(s)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>}
                    {!viewOnly && <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive hover:bg-destructive/10" onClick={() => setSummerDeleteTarget(s)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <p className="text-sm font-medium flex items-center gap-1.5">
                <Sun className="h-4 w-4 text-muted-foreground" />
                Sem Breaks (students)
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">Winter and summer semester breaks. Classes are suspended for students; faculty continue to work.</p>
            </div>
            {!viewOnly && <Button variant="outline" size="sm" onClick={() => { setSemBreakForm(emptySemBreakForm(academicSessionLabel(currentAcademicStartYear()))); setSemBreakOpen(true); }}>
              <Plus className="h-3.5 w-3.5 mr-1.5" />Set Sem Break
            </Button>}
          </div>
          {isSemBreaksLoading ? (
            <div className="h-10 bg-muted animate-pulse rounded-lg" />
          ) : semBreaks.length === 0 ? (
            <p className="text-xs text-muted-foreground">No semester breaks have been set.</p>
          ) : (
            <div className="space-y-2">
              {semBreaks.map((s) => (
                <div key={s.id} className="flex items-center justify-between gap-3 rounded-lg border p-3 flex-wrap">
                  <div className="text-sm">
                    <span className="font-medium">{SEM_BREAK_LABELS[s.kind]}</span>
                    <span className="text-muted-foreground"> &middot; {s.academicYear} &middot; {formatDate(s.fromDate)} &ndash; {formatDate(s.toDate)}</span>
                    <span className="text-xs text-muted-foreground"> &middot; {s.hostelersOutingAllowed ? "hostellers: outing permitted" : "hostellers: no outing"}</span>
                  </div>
                  {!viewOnly && <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive hover:bg-destructive/10" onClick={() => setSemBreakDeleteTarget(s)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {!viewOnly && bridgeSuggestions.length > 0 && (
        <Card>
          <CardContent className="p-4 space-y-2">
            <p className="text-sm font-medium">Possible compensatory holidays</p>
            <p className="text-xs text-muted-foreground">These days fall between two holidays. Declare one to give a longer break; a compensatory Sunday is optional.</p>
            <div className="flex flex-wrap gap-2">
              {bridgeSuggestions.map((k) => (
                <Button key={k} variant="outline" size="sm" onClick={() => startBridge(k)}>
                  {formatDate(k)}
                </Button>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="p-4 grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label>Academic Year</Label>
            <Select value={selectedAcademicYear} onValueChange={(v) => { setSelectedAcademicYear(v); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_SENTINEL}>All Years</SelectItem>
                {academicYearOptions.map((y) => <SelectItem key={y} value={y}>{y}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Month</Label>
            <Select value={selectedMonth || ALL_SENTINEL} onValueChange={(v) => { setSelectedMonth(v === ALL_SENTINEL ? "" : v); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_SENTINEL}>All Months</SelectItem>
                {MONTH_NAMES.map((name, idx) => (
                  <SelectItem key={idx + 1} value={String(idx + 1)}>{name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>General / Special</Label>
            <Select value={selectedKind || ALL_SENTINEL} onValueChange={(v) => setSelectedKind(v === ALL_SENTINEL ? "" : (v as HolidayKind))}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_SENTINEL}>All</SelectItem>
                {(Object.keys(HOLIDAY_KIND_LABELS) as HolidayKind[]).map((k) => <SelectItem key={k} value={k}>{HOLIDAY_KIND_LABELS[k]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <Button disabled={isLoading} onClick={() => { setApplied({ year: selectedAcademicYear, month: selectedMonth, kind: selectedKind }); load(); }}>
            Load
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="space-y-2 p-4">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-10 bg-muted animate-pulse rounded-lg" />
              ))}
            </div>
          ) : filteredHolidays.length === 0 ? (
            <div className="p-4">
              <EmptyState
                icon={<CalendarDays className="h-6 w-6" />}
                title={holidays.length === 0 ? "No holidays added yet" : "No holidays for this filter"}
                description={
                  holidays.length === 0
                    ? "Add holidays so they count in the Leave History Report."
                    : "Try a different academic year, month or holiday type."
                }
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Name</th>
                    <th className="px-4 py-3">Academic Year</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">General / Special</th>
                    <th className="px-4 py-3">Applies To</th>
                    <th className="px-4 py-3">Details</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {filteredHolidays.map((h) => (
                    <tr key={h.id}>
                      <td className="px-4 py-2.5 whitespace-nowrap">{formatDate(h.date)}</td>
                      <td className="px-4 py-2.5 font-medium text-foreground">{h.name}</td>
                      <td className="px-4 py-2.5 text-muted-foreground">{h.academicYear}</td>
                      <td className="px-4 py-2.5">
                        <Badge variant="secondary" className="text-xs">
                          {h.category && h.category !== "REGULAR" ? HOLIDAY_CATEGORY_LABELS[h.category] : HOLIDAY_TYPE_LABELS[h.type]}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge variant={h.holidayKind === "SPECIAL" ? "destructive" : "outline"} className="text-xs">
                          {HOLIDAY_KIND_LABELS[h.holidayKind ?? "GENERAL"]}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge variant="outline" className="text-xs">{HOLIDAY_AUDIENCE_LABELS[h.appliesTo ?? "BOTH"]}</Badge>
                        <p className="mt-1 text-xs text-muted-foreground">{holidayScopeLabel(h) || "Whole College"}</p>
                      </td>
                      <td className="px-4 py-2.5 text-xs text-muted-foreground space-y-0.5">
                        <p>
                          {h.hostelersOutingAllowed == null
                            ? "Hostellers: not stated"
                            : h.hostelersOutingAllowed ? "Hostellers: outing permitted" : "Hostellers: no outing"}
                        </p>
                        {h.category === "BRIDGE" && h.compensatoryDateKey && (
                          <p>
                            Compensated on Sunday {formatDate(h.compensatoryDateKey)} ({DAY_NAMES[h.compensatoryFollowsDay ?? ""] ?? ""} timetable):{" "}
                            {h.compensatoryEnabled ? "working day" : "awaiting Principal / VP"}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        {!viewOnly && <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Edit holiday" onClick={() => openEdit(h)}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>}
                        {!viewOnly && <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive hover:bg-destructive/10" onClick={() => setDeleteTarget(h)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <CalendarCheck className="h-4 w-4" />Working Days
            </CardTitle>
            <CardDescription>Make a Sunday a working day for selected roles. It remains a holiday for everyone else.</CardDescription>
          </div>
          {!viewOnly && <Button size="sm" onClick={() => setWorkingDayOpen(true)}>
            <Plus className="h-4 w-4 mr-2" />Add Working Day
          </Button>}
        </CardHeader>
        <CardContent className="p-0">
          {isLoadingWorkingDays ? (
            <div className="space-y-2 p-4">
              {[1, 2].map((i) => <div key={i} className="h-10 bg-muted animate-pulse rounded-lg" />)}
            </div>
          ) : workingDays.length === 0 ? (
            <div className="p-4">
              <EmptyState
                icon={<CalendarCheck className="h-6 w-6" />}
                title="No working-day overrides yet"
                description="Add one when a role must work on a Sunday."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Reason</th>
                    <th className="px-4 py-3">Duration</th>
                    <th className="px-4 py-3">Roles Required</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {workingDays.map((w) => (
                    <tr key={w.id}>
                      <td className="px-4 py-2.5 whitespace-nowrap">{formatDate(w.date)}</td>
                      <td className="px-4 py-2.5 font-medium text-foreground">{w.reason}</td>
                      <td className="px-4 py-2.5">
                        <Badge variant="outline" className="text-xs">
                          {w.isHalfDay ? `Half Day (${w.halfDaySession === "AN" ? "Afternoon" : "Forenoon"})` : "Full Day"}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex flex-wrap gap-1">
                          {w.roles.map((r) => (
                            <Badge key={r} variant="secondary" className="text-xs">{ROLE_LABELS[r] ?? r}</Badge>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {!viewOnly && <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive hover:bg-destructive/10" onClick={() => setWorkingDayDeleteTarget(w)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setForm(emptyForm()); setEditing(null); } }}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Holiday" : "Add Holiday"}</DialogTitle>
            <DialogDescription>Added holidays are counted in the Holidays column of the Leave History Report for their month.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Category</Label>
              <Select disabled={!!editing} value={form.category} onValueChange={(v) => setForm((f) => ({ ...f, category: v as HolidayCategory, appliesTo: v === "CLASS_SUSPENDED" ? "STUDENTS" : "BOTH", holidayKind: v === "CLASS_SUSPENDED" ? "SPECIAL" : "GENERAL" }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {HOLIDAY_CATEGORIES.map((c) => (
                    <SelectItem key={c} value={c}>{HOLIDAY_CATEGORY_LABELS[c]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">{CATEGORY_HINT[form.category]}</p>
            </div>
            <div className="space-y-2">
              <Label>General / Special</Label>
              <Select value={form.holidayKind} onValueChange={(v) => setForm((f) => ({ ...f, holidayKind: v as HolidayKind }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(HOLIDAY_KIND_LABELS) as HolidayKind[]).map((k) => <SelectItem key={k} value={k}>{HOLIDAY_KIND_LABELS[k]}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Special = an unplanned holiday such as a bandh, a cyclone or classwork suspended.</p>
            </div>
            <div className="space-y-2">
              <Label>Date</Label>
              <Input
                type="date"
                value={form.date}
                onChange={(e) => setForm((f) => ({
                  ...f,
                  date: e.target.value,
                  compensatoryDateKey: f.category === "BRIDGE" && e.target.value ? nextSundayAfter(e.target.value) : f.compensatoryDateKey,
                }))}
              />
            </div>
            <div className="space-y-2">
              <Label>{form.category === "CLASS_SUSPENDED" ? "Reason" : "Name"}</Label>
              <Input
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder={form.category === "CLASS_SUSPENDED" ? "e.g. Cyclone warning" : "e.g. Independence Day"}
              />
            </div>
            {form.category === "REGULAR" && (
            <div className="space-y-2">
              <Label>Type</Label>
              <Select value={form.type} onValueChange={(v) => setForm((f) => ({ ...f, type: v as HolidayType }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {HOLIDAY_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>{HOLIDAY_TYPE_LABELS[t]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            )}
            {form.category !== "BRIDGE" && (
            <div className="space-y-2">
              <Label>{form.category === "CLASS_SUSPENDED" ? "Who is affected?" : "Applies To"}</Label>
              <Select value={form.appliesTo} onValueChange={(v) => setForm((f) => ({ ...f, appliesTo: v as HolidayAudience }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {HOLIDAY_AUDIENCES.map((a) => (
                    <SelectItem key={a} value={a}>
                      {form.category === "CLASS_SUSPENDED"
                        ? (a === "BOTH" ? "Students and faculty" : "Students only")
                        : HOLIDAY_AUDIENCE_LABELS[a]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {form.appliesTo === "STUDENTS" && (
                <p className="text-xs text-muted-foreground">Faculty continue to work and their leave is not affected.</p>
              )}
            </div>
            )}
            {form.category !== "BRIDGE" && (
            <div className="space-y-3 rounded-lg border p-3">
              <div>
                <Label>Only For (optional)</Label>
                <p className="text-xs text-muted-foreground">
                  Leave both empty for the whole college. Pick years and / or branches to give the holiday to those students only;
                  faculty of the branches picked get the day off too.
                </p>
              </div>
              <div className="space-y-1.5">
                <p className="text-xs font-medium">Years</p>
                <div className="flex flex-wrap gap-1.5">
                  {yearOptions.length === 0 && <span className="text-xs text-muted-foreground">No Years Taught set for any department.</span>}
                  {yearOptions.map((y) => {
                    const on = form.years.includes(y);
                    return (
                      <Button key={y} type="button" size="sm" variant={on ? "default" : "outline"} className="h-7 px-2.5" aria-pressed={on}
                        onClick={() => setForm((f) => ({ ...f, years: on ? f.years.filter((v) => v !== y) : [...f.years, y].sort((a, b) => a - b) }))}>
                        Year {ROMAN[y] ?? y}
                      </Button>
                    );
                  })}
                </div>
              </div>
              <div className="space-y-1.5">
                <p className="text-xs font-medium">Branches</p>
                <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
                  {[...new Set([...branchOptions.map((b) => b.name), ...form.departments])].map((name) => {
                    const on = form.departments.includes(name);
                    return (
                      <Button key={name} type="button" size="sm" variant={on ? "default" : "outline"} className="h-7 px-2.5" aria-pressed={on}
                        onClick={() => setForm((f) => ({ ...f, departments: on ? f.departments.filter((v) => v !== name) : [...f.departments, name] }))}>
                        {name}
                      </Button>
                    );
                  })}
                </div>
              </div>
              {(form.years.length > 0 || form.departments.length > 0) && (
                <p className="text-xs text-muted-foreground">
                  For: {holidayScopeLabel(form)}{form.departments.length === 0 && " - students only; faculty still work."}
                </p>
              )}
            </div>
            )}
            {form.category === "BRIDGE" && !editing && (
              <div className="space-y-2 rounded-lg border p-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <Label>Is this holiday compensated?</Label>
                    <p className="text-xs text-muted-foreground">
                      Optional. If yes, a Sunday is worked in its place, running the timetable of the day being compensated. The Principal or Vice Principal decides whether it is actually worked.
                    </p>
                  </div>
                  <SegmentedTabs
                    value={form.offerCompensatory ? "YES" : "NO"}
                    onChange={(v) => setForm((f) => ({ ...f, offerCompensatory: v === "YES" }))}
                    options={[{ key: "YES", label: "Yes" }, { key: "NO", label: "No" }]}
                  />
                </div>
                {form.offerCompensatory && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label>Day being compensated</Label>
                      <Select
                        value={form.compensatoryFollowsDay || ALL_SENTINEL}
                        onValueChange={(v) => setForm((f) => ({ ...f, compensatoryFollowsDay: v === ALL_SENTINEL ? "" : v }))}
                      >
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value={ALL_SENTINEL}>The holiday&rsquo;s own weekday</SelectItem>
                          {Object.entries(DAY_NAMES).map(([k, label]) => <SelectItem key={k} value={k}>{label}&rsquo;s timetable</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label>Shifted to (a Sunday)</Label>
                      <Input
                        type="date"
                        value={form.compensatoryDateKey}
                        min={form.date || undefined}
                        onChange={(e) => setForm((f) => ({ ...f, compensatoryDateKey: e.target.value }))}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}
            <div className="space-y-2">
              <Label>Hostellers permitted to go out (outing)?</Label>
              <SegmentedTabs
                value={form.hostelersOutingAllowed ? "YES" : "NO"}
                onChange={(v) => setForm((f) => ({ ...f, hostelersOutingAllowed: v === "YES" }))}
                options={[
                  { key: "YES", label: "Yes" },
                  { key: "NO", label: "No" },
                ]}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={() => void handleAdd()} loading={isSaving}>{editing ? "Save Changes" : "Add Holiday"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={summerOpen} onOpenChange={setSummerOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Set Summer Vacation</DialogTitle>
            <DialogDescription>One range per academic year. Setting it again for the same year replaces the existing range.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Academic Year</Label>
              <Select value={summerForm.academicYear} onValueChange={(v) => setSummerForm((f) => ({ ...f, academicYear: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {recentAcademicSessions().map((y) => <SelectItem key={y} value={y}>{y}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>From</Label>
                <Input type="date" value={summerForm.fromDate} onChange={(e) => setSummerForm((f) => ({ ...f, fromDate: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label>To</Label>
                <Input type="date" value={summerForm.toDate} min={summerForm.fromDate || undefined} onChange={(e) => setSummerForm((f) => ({ ...f, toDate: e.target.value }))} />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSummerOpen(false)}>Cancel</Button>
            <Button onClick={() => void handleSaveSummerHoliday()} loading={isSummerSaving}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={semBreakOpen} onOpenChange={setSemBreakOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Set Semester Break</DialogTitle>
            <DialogDescription>For students only. One winter and one summer break per academic year; setting it again replaces the existing break.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Academic Year</Label>
                <Select value={semBreakForm.academicYear} onValueChange={(v) => setSemBreakForm((f) => ({ ...f, academicYear: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {recentAcademicSessions().map((y) => <SelectItem key={y} value={y}>{y}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Break</Label>
                <Select value={semBreakForm.kind} onValueChange={(v) => setSemBreakForm((f) => ({ ...f, kind: v as SemBreakKind }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {SEM_BREAK_KINDS.map((k) => <SelectItem key={k} value={k}>{SEM_BREAK_LABELS[k]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>From</Label>
                <Input type="date" value={semBreakForm.fromDate} onChange={(e) => setSemBreakForm((f) => ({ ...f, fromDate: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label>To</Label>
                <Input type="date" value={semBreakForm.toDate} min={semBreakForm.fromDate || undefined} onChange={(e) => setSemBreakForm((f) => ({ ...f, toDate: e.target.value }))} />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Hostellers permitted to go out (outing)?</Label>
              <SegmentedTabs
                value={semBreakForm.hostelersOutingAllowed ? "YES" : "NO"}
                onChange={(v) => setSemBreakForm((f) => ({ ...f, hostelersOutingAllowed: v === "YES" }))}
                options={[
                  { key: "YES", label: "Yes" },
                  { key: "NO", label: "No" },
                ]}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSemBreakOpen(false)}>Cancel</Button>
            <Button onClick={() => void handleSaveSemBreak()} loading={isSemBreakSaving}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!semBreakDeleteTarget}
        onOpenChange={(open) => { if (!open) setSemBreakDeleteTarget(null); }}
        title="Remove sem break?"
        description={`This will remove the ${semBreakDeleteTarget ? SEM_BREAK_LABELS[semBreakDeleteTarget.kind] : ""} for ${semBreakDeleteTarget?.academicYear ?? ""}. Classes will run on those dates again.`}
        confirmLabel="Remove"
        variant="destructive"
        onConfirm={() => void handleDeleteSemBreak()}
        loading={isSemBreakDeleting}
      />

      <ConfirmDialog
        open={!!summerDeleteTarget}
        onOpenChange={(open) => { if (!open) setSummerDeleteTarget(null); }}
        title="Remove summer holidays?"
        description={`This will remove the ${summerDeleteTarget?.academicYear ?? ""} summer holidays range and its Leave-module banner. This cannot be undone.`}
        confirmLabel="Remove"
        variant="destructive"
        onConfirm={() => void handleDeleteSummerHoliday()}
        loading={isSummerDeleting}
      />

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}
        title="Remove holiday?"
        description={`This will remove "${deleteTarget?.name ?? ""}" from the academic calendar. This cannot be undone.`}
        confirmLabel="Remove"
        variant="destructive"
        onConfirm={() => void handleDelete()}
        loading={isDeleting}
      />

      <Dialog open={workingDayOpen} onOpenChange={(o) => { setWorkingDayOpen(o); if (!o) setWorkingDayForm(emptyWorkingDayForm()); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add Working Day</DialogTitle>
            <DialogDescription>Only the roles selected below work on this date. It remains a holiday for everyone else.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Date</Label>
              <Input type="date" value={workingDayForm.date} onChange={(e) => setWorkingDayForm((f) => ({ ...f, date: e.target.value }))} />
            </div>
            <div className="space-y-2">
              <Label>Reason</Label>
              <Input
                value={workingDayForm.reason}
                onChange={(e) => setWorkingDayForm((f) => ({ ...f, reason: e.target.value }))}
                placeholder="NAAC Inspection"
              />
            </div>
            <div className="space-y-2">
              <Label>Roles Required</Label>
              <div className="flex flex-wrap gap-1.5">
                {WORKING_DAY_ELIGIBLE_ROLES.map((r) => {
                  const active = workingDayForm.roles.includes(r);
                  return (
                    <Badge
                      key={r}
                      variant={active ? "secondary" : "outline"}
                      className="cursor-pointer text-xs"
                      onClick={() => toggleWorkingDayRole(r)}
                    >
                      {active && <Check className="h-3 w-3 mr-1" />}{ROLE_LABELS[r]}
                    </Badge>
                  );
                })}
              </div>
            </div>
            <div className="space-y-2">
              <Label>Duration</Label>
              <SegmentedTabs
                value={workingDayForm.isHalfDay ? "HALF" : "FULL"}
                onChange={(v) => setWorkingDayForm((f) => ({ ...f, isHalfDay: v === "HALF" }))}
                options={[
                  { key: "FULL", label: "Full day" },
                  { key: "HALF", label: "Half day" },
                ]}
              />
              {workingDayForm.isHalfDay && (
                <Select
                  value={workingDayForm.halfDaySession}
                  onValueChange={(v) => setWorkingDayForm((f) => ({ ...f, halfDaySession: v as "FN" | "AN" }))}
                >
                  <SelectTrigger className="mt-1.5"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="FN">Forenoon</SelectItem>
                    <SelectItem value="AN">Afternoon</SelectItem>
                  </SelectContent>
                </Select>
              )}
              <p className="text-[11px] text-muted-foreground">
                {workingDayForm.isHalfDay
                  ? "Leave on this day costs half a day."
                  : "Leave on this day costs one full day."}
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setWorkingDayOpen(false)}>Cancel</Button>
            <Button onClick={() => void handleAddWorkingDay()} loading={isSavingWorkingDay}>Add Working Day</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!workingDayDeleteTarget}
        onOpenChange={(open) => { if (!open) setWorkingDayDeleteTarget(null); }}
        title="Remove working day?"
        description={`This will remove "${workingDayDeleteTarget?.reason ?? ""}" and restore it as a normal day off for the roles listed. This cannot be undone.`}
        confirmLabel="Remove"
        variant="destructive"
        onConfirm={() => void handleDeleteWorkingDay()}
        loading={isDeletingWorkingDay}
      />
    </div>
  );
}
