"use client";

import { MonthSections } from "@/components/holidays/MonthSections";
import { HolidaySheet, toYmd } from "@/components/holidays/HolidaySheet";
import { useCollegeViewOnly } from "@/hooks/useCollegeViewOnly";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { holidaysBaseFor } from "@/lib/college/holidaysBase";
import { Plus, Trash2, CalendarDays, Pencil, Sun, CalendarCheck, Check, Upload } from "lucide-react";
import { PrincipalHolidaysTabs } from "@/components/holidays/PrincipalHolidaysTabs";
import { AcademicCalendarView } from "@/components/semester/AcademicCalendarView";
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
import { cn, formatDate, toDate, toDateInputValue } from "@/lib/utils";
import { holidayScopeLabel } from "@/lib/college/holidayScope";
import { recentCalendarYears } from "@/lib/college/holidayYearTable";
import { WORKING_DAY_ELIGIBLE_ROLES } from "@/lib/attendance/workingDays";
import { nextSundayAfter, suggestBridgeDays } from "@/lib/college/holidayCalendar";
import { istDateKey } from "@/lib/attendance/istTime";
import { HOLIDAY_TYPE_LABELS, HOLIDAY_AUDIENCE_LABELS, HOLIDAY_CATEGORY_LABELS, HOLIDAY_KIND_LABELS, SEM_BREAK_LABELS, ROLE_LABELS } from "@/types";
import type { Holiday, HolidayAudience, HolidayCategory, HolidayKind, HolidayType, SemBreak, SemBreakKind, UserRole, WorkingDayOverride } from "@/types";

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

function emptySemBreakForm(academicYear = istDateKey().slice(0, 4)) {
  return { academicYear, kind: "WINTER" as SemBreakKind, fromDate: "", toDate: "", hostelersOutingAllowed: false };
}

function emptyWorkingDayForm() {
  return { date: "", reason: "", roles: [] as UserRole[], isHalfDay: false, halfDaySession: "FN" as "FN" | "AN" };
}

/** A pickable option in the Add Holiday dialog; the tick marks it as picked without relying on color. */
function ChoiceButton({ selected, disabled, onClick, children }: { selected: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-10 items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        selected ? "border-primary bg-primary/10 text-primary" : "border-input bg-background text-foreground hover:bg-accent",
      )}
    >
      {selected && <Check className="size-4 shrink-0" />}
      {children}
    </button>
  );
}

// Academic Calendar Holidays - maintained by Academics, feeds the "Holidays"
// column on the Leave History Report (see LeaveHistoryReport.tsx), which
// used to just show "-" since nothing ever populated this collection.
export default function AcademicsHolidaysPage() {
  const pathname = usePathname();
  const holidaysBase = holidaysBaseFor(pathname);
  // Principal / VP / College Admin / College Office read the calendar on their Academic Calendar page; Academics has no such page.
  const calendarTab = !!pathname?.startsWith("/academics");
  // The College Office reads the Principal's Academic Calendar (lib/auth/officeView.ts): nothing to add, edit or delete.
  const viewOnly = useCollegeViewOnly() && holidaysBase.startsWith("/principal");
  const inPrincipal = holidaysBase.startsWith("/principal");
  // "View" = the printed list everyone else sees; a view-only caller starts there.
  const [pickedTab, setPickedTab] = useState<"MANAGE" | "VIEW" | "CALENDAR" | null>(null);
  const tab = pickedTab ?? (viewOnly ? "VIEW" : "MANAGE");
  const [sheetYear, setSheetYear] = useState(() => istDateKey().slice(0, 4));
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
  const [selectedYear, setSelectedYear] = useState(ALL_SENTINEL);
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

  // Sem Breaks - students-only winter/summer break ranges (faculty keep
  // working). Several per year, one per kind.
  const [semBreaks, setSemBreaks] = useState<SemBreak[]>([]);
  const [isSemBreaksLoading, setIsSemBreaksLoading] = useState(true);
  const [semBreakOpen, setSemBreakOpen] = useState(false);
  const [semBreakForm, setSemBreakForm] = useState(() => emptySemBreakForm());
  const [isSemBreakSaving, setIsSemBreakSaving] = useState(false);
  const [semBreakDeleteTarget, setSemBreakDeleteTarget] = useState<SemBreak | null>(null);
  const [isSemBreakDeleting, setIsSemBreakDeleting] = useState(false);

  // Calendar years that hold a holiday, plus this one.
  const holidayYearOptions = useMemo(
    () => Array.from(new Set([istDateKey().slice(0, 4), ...holidays.map((h) => toYmd(h.date).slice(0, 4))])).sort().reverse(),
    [holidays]
  );

  const filteredHolidays = useMemo(
    () => holidays.filter((h) => {
      if (applied.year !== ALL_SENTINEL && toYmd(h.date).slice(0, 4) !== applied.year) return false;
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
    void (async () => { load(); loadSemBreaks(); })();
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
      toast({ variant: "destructive", title: "Year, from date and to date are all required" });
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

  return (
    <div className="space-y-6">
      {(inPrincipal || holidaysBase.startsWith("/college-office")) && <PrincipalHolidaysTabs active="holidays" />}
      <PageHeader
        title={inPrincipal ? "Holidays" : "List of Holidays"}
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

      <SegmentedTabs
        value={tab}
        onChange={(v) => setPickedTab(v as "MANAGE" | "VIEW" | "CALENDAR")}
        options={[{ key: "MANAGE", label: viewOnly ? "Details" : "Manage" }, { key: "VIEW", label: "View" }, ...(calendarTab ? [{ key: "CALENDAR", label: "Academic Calendar" }] : [])]}
      />

      {tab === "CALENDAR" ? (
        <AcademicCalendarView />
      ) : tab === "VIEW" ? (
        <HolidaySheet holidays={holidays} year={sheetYear} onYearChange={setSheetYear} forStaff canEditNote={!viewOnly} />
      ) : (
      <>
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
            {!viewOnly && <Button variant="outline" size="sm" onClick={() => { setSemBreakForm(emptySemBreakForm()); setSemBreakOpen(true); }}>
              <Plus className="h-3.5 w-3.5 mr-1.5" />Set Sem Break
            </Button>}
          </div>
          {isSemBreaksLoading ? (
            <div className="h-10 bg-muted animate-shimmer rounded-lg" />
          ) : semBreaks.length === 0 ? (
            <p className="text-xs text-muted-foreground">No semester breaks have been set.</p>
          ) : (
            <div className="space-y-2">
              {semBreaks.map((s) => (
                <div key={s.id} className="flex items-center justify-between gap-3 rounded-lg border p-3 flex-wrap">
                  <div className="text-sm">
                    <span className="font-medium">{SEM_BREAK_LABELS[s.kind]}</span>
                    <span className="text-muted-foreground"> &middot; {toYmd(s.fromDate).slice(0, 4)} &middot; {formatDate(s.fromDate)} &ndash; {formatDate(s.toDate)}</span>                  </div>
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
            <Label>Year</Label>
            <Select value={selectedYear} onValueChange={setSelectedYear}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_SENTINEL}>All Years</SelectItem>
                {holidayYearOptions.map((y) => <SelectItem key={y} value={y}>{y}</SelectItem>)}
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
          <Button disabled={isLoading} onClick={() => { setApplied({ year: selectedYear, month: selectedMonth, kind: selectedKind }); load(); }}>
            Load
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="space-y-2 p-4">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-10 bg-muted animate-shimmer rounded-lg" />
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
                    : "Try a different year, month or holiday type."
                }
              />
            </div>
          ) : (
            <MonthSections items={filteredHolidays} render={(monthHolidays) => (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs font-medium text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Name</th>
                    <th className="px-4 py-3">Year</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">General / Special</th>
                    <th className="px-4 py-3">Applies To</th>
                    <th className="px-4 py-3">Details</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {monthHolidays.map((h) => (
                    <tr key={h.id}>
                      <td className="px-4 py-2.5 whitespace-nowrap">{formatDate(h.date)}</td>
                      <td className="px-4 py-2.5 font-medium text-foreground">{h.name}</td>
                      <td className="px-4 py-2.5 text-muted-foreground">{toYmd(h.date).slice(0, 4)}</td>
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
            )} />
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
              {[1, 2].map((i) => <div key={i} className="h-10 bg-muted animate-shimmer rounded-lg" />)}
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
                <thead className="bg-muted/50 text-left text-xs font-medium text-muted-foreground">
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

      </>
      )}

      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setForm(emptyForm()); setEditing(null); } }}>
        <DialogContent className="flex max-w-2xl flex-col gap-0 overflow-hidden p-0">
          <DialogHeader className="border-b px-6 py-4 pr-12 text-left">
            <DialogTitle>{editing ? "Edit Holiday" : "Add Holiday"}</DialogTitle>
            <DialogDescription>Counted in the Holidays column of the Leave History Report for its month.</DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-4">
            <div className="space-y-2">
              <Label>Category</Label>
              <div role="group" aria-label="Category" className="grid gap-2 sm:grid-cols-3">
                {HOLIDAY_CATEGORIES.map((c) => (
                  <ChoiceButton
                    key={c}
                    selected={form.category === c}
                    disabled={!!editing}
                    onClick={() => {
                      if (form.category === c) return;
                      setForm((f) => ({ ...f, category: c, appliesTo: c === "CLASS_SUSPENDED" ? "STUDENTS" : "BOTH", holidayKind: c === "CLASS_SUSPENDED" ? "SPECIAL" : "GENERAL" }));
                    }}
                  >
                    {HOLIDAY_CATEGORY_LABELS[c]}
                  </ChoiceButton>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">{CATEGORY_HINT[form.category]}</p>
            </div>

            <div className="grid gap-4 border-t pt-4 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="holiday-name">{form.category === "CLASS_SUSPENDED" ? "Reason" : "Name"}</Label>
                <Input
                  id="holiday-name"
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder={form.category === "CLASS_SUSPENDED" ? "e.g. Cyclone warning" : "e.g. Independence Day"}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="holiday-date">Date</Label>
                <Input
                  id="holiday-date"
                  type="date"
                  value={form.date}
                  onChange={(e) => setForm((f) => ({
                    ...f,
                    date: e.target.value,
                    compensatoryDateKey: f.category === "BRIDGE" && e.target.value ? nextSundayAfter(e.target.value) : f.compensatoryDateKey,
                  }))}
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
              <div className="space-y-2 sm:col-span-2">
                <Label>General / Special</Label>
                <div>
                  <SegmentedTabs
                    value={form.holidayKind}
                    onChange={(v) => setForm((f) => ({ ...f, holidayKind: v as HolidayKind }))}
                    options={(Object.keys(HOLIDAY_KIND_LABELS) as HolidayKind[]).map((k) => ({ key: k, label: HOLIDAY_KIND_LABELS[k] }))}
                  />
                </div>
                <p className="text-xs text-muted-foreground">Special is an unplanned holiday, such as a bandh or a cyclone.</p>
              </div>
            </div>

            {form.category !== "BRIDGE" && (
              <div className="space-y-4 border-t pt-4">
                <div className="space-y-2">
                  <Label>{form.category === "CLASS_SUSPENDED" ? "Who Is Affected" : "Applies To"}</Label>
                  <div>
                    <SegmentedTabs
                      value={form.appliesTo}
                      onChange={(v) => setForm((f) => ({ ...f, appliesTo: v as HolidayAudience }))}
                      options={HOLIDAY_AUDIENCES.map((a) => ({
                        key: a,
                        label: form.category === "CLASS_SUSPENDED" ? (a === "BOTH" ? "Students and Faculty" : "Students Only") : HOLIDAY_AUDIENCE_LABELS[a],
                      }))}
                    />
                  </div>
                  {form.appliesTo === "STUDENTS" && (
                    <p className="text-xs text-muted-foreground">Faculty continue to work and their leave is not affected.</p>
                  )}
                </div>

                <div className="space-y-4 rounded-xl border p-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="space-y-1">
                      <p className="text-sm font-medium">Only For (Optional)</p>
                      <p className="text-xs text-muted-foreground">
                        {form.years.length === 0 && form.departments.length === 0
                          ? "Whole college. Pick years or branches to limit it to those students; faculty of a picked branch get the day off too."
                          : <>For: {holidayScopeLabel(form)}{form.departments.length === 0 && " - students only; faculty still work."}</>}
                      </p>
                    </div>
                    {(form.years.length > 0 || form.departments.length > 0) && (
                      <Button type="button" variant="ghost" size="sm" onClick={() => setForm((f) => ({ ...f, years: [], departments: [] }))}>Clear</Button>
                    )}
                  </div>
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-muted-foreground">Years</p>
                    <div className="flex flex-wrap gap-2">
                      {yearOptions.length === 0 && <span className="text-xs text-muted-foreground">No Years Taught set for any department.</span>}
                      {yearOptions.map((y) => {
                        const on = form.years.includes(y);
                        return (
                          <ChoiceButton key={y} selected={on}
                            onClick={() => setForm((f) => ({ ...f, years: on ? f.years.filter((v) => v !== y) : [...f.years, y].sort((a, b) => a - b) }))}>
                            Year {ROMAN[y] ?? y}
                          </ChoiceButton>
                        );
                      })}
                    </div>
                  </div>
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-muted-foreground">Branches</p>
                    <div className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
                      {[...new Set([...branchOptions.map((b) => b.name), ...form.departments])].map((name) => {
                        const on = form.departments.includes(name);
                        return (
                          <ChoiceButton key={name} selected={on}
                            onClick={() => setForm((f) => ({ ...f, departments: on ? f.departments.filter((v) => v !== name) : [...f.departments, name] }))}>
                            {name}
                          </ChoiceButton>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div className="divide-y rounded-xl border">
              {form.category === "BRIDGE" && !editing && (
                <div className="space-y-4 p-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="space-y-1">
                      <Label htmlFor="holiday-compensated">Compensated on a Sunday</Label>
                      <p className="text-xs text-muted-foreground">
                        Optional. A Sunday is worked in its place, on the timetable of the day being compensated. The Principal or Vice Principal decides whether it is actually worked.
                      </p>
                    </div>
                    <Switch
                      id="holiday-compensated"
                      checked={form.offerCompensatory}
                      onCheckedChange={(on) => setForm((f) => ({ ...f, offerCompensatory: on }))}
                    />
                  </div>
                  {form.offerCompensatory && (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-2">
                        <Label>Day Being Compensated</Label>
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
                      <div className="space-y-2">
                        <Label htmlFor="holiday-shifted">Shifted To (a Sunday)</Label>
                        <Input
                          id="holiday-shifted"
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
              <div className="flex items-center justify-between gap-4 p-4">
                <Label htmlFor="holiday-outing">Hostellers Permitted to Go Out (Outing)</Label>
                <Switch
                  id="holiday-outing"
                  checked={form.hostelersOutingAllowed}
                  onCheckedChange={(on) => setForm((f) => ({ ...f, hostelersOutingAllowed: on }))}
                />
              </div>
            </div>
          </div>

          <DialogFooter className="border-t px-6 py-4">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={() => void handleAdd()} loading={isSaving}>{editing ? "Save Changes" : "Add Holiday"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={semBreakOpen} onOpenChange={setSemBreakOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Set Semester Break</DialogTitle>
            <DialogDescription>For students only. One winter and one summer break per year; setting it again replaces the existing break.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Year</Label>
                <Select value={semBreakForm.academicYear} onValueChange={(v) => setSemBreakForm((f) => ({ ...f, academicYear: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {recentCalendarYears(istDateKey()).map((y) => <SelectItem key={y} value={y}>{y}</SelectItem>)}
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
                <Input type="date" value={semBreakForm.fromDate} max={semBreakForm.toDate || undefined} onChange={(e) => setSemBreakForm((f) => ({ ...f, fromDate: e.target.value }))} />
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
        description={`This will remove the ${semBreakDeleteTarget ? SEM_BREAK_LABELS[semBreakDeleteTarget.kind] : ""} for ${semBreakDeleteTarget ? toYmd(semBreakDeleteTarget.fromDate).slice(0, 4) : ""}. Classes will run on those dates again.`}
        confirmLabel="Remove"
        variant="destructive"
        onConfirm={() => void handleDeleteSemBreak()}
        loading={isSemBreakDeleting}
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
              <p className="text-xs text-muted-foreground">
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
