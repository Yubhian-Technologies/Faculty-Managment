"use client";

import { fetchDepartments, invalidateDepartments } from "@/lib/client/departmentsFetch";
import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { LoadButton } from "@/components/shared/LoadButton";
import { UserPlus, Eye, Upload, Trash2, LogIn, FileDown, UserCog, History, Pencil, ArrowUp, ArrowDown, X, ScanEye, ListOrdered } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Avatar } from "@/components/shared/Avatar";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ExportFacultyDialog } from "@/components/faculty/ExportFacultyDialog";
import { ArrangeHandle } from "@/components/faculty/ArrangeHandle";
import { moveToPosition } from "@/lib/faculty/arrangeMove";
import { useReadOnlyAccess } from "@/hooks/useReadOnlyAccess";
import { toast } from "@/hooks/useToast";
import { useMyDepartments } from "@/hooks/useMyDepartments";
import { downloadFacultyResume, previewFacultyResumeHtml } from "@/lib/faculty/downloadFacultyResume";
import { ResumePreviewDialog } from "@/components/faculty/ResumePreviewDialog";
import { DEFAULT_RESUME_SECTIONS } from "@/lib/pdf/resumeSections";
import { ResumeSectionsDialog } from "@/components/faculty/ResumeSectionsDialog";
import { ResearchAreaFilter } from "@/components/faculty/ResearchAreaFilter";
import { filterByResearchArea, researchQueryActive } from "@/lib/faculty/researchAreas";
import { FacultyDesignationCell, FacultyExperienceCell, FacultyStatusCell, JoiningLine, OfficeOnlyBadge } from "@/components/faculty/facultyListCells";
import type { ResumeSectionKey } from "@/lib/pdf/resumeSections";
import { hasSupportingStaffSplit } from "@/lib/designations/config";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { useFacultyDisplayNames } from "@/hooks/useFacultyDisplayNames";
import { toDate } from "@/lib/utils";
import { allPreviousExperienceEntries, experienceBreakdown } from "@/lib/faculty/experienceCalc";
import { compareDefaultFacultyOrder } from "@/lib/faculty/listOrder";
import type { FacultyMember, CollegeType, Department } from "@/types";
import { DESIGNATION_LABELS, isFacultyAvailable } from "@/types";
import { useListUrlSync } from "@/hooks/useListUrlSync";
import { buildListUrl, readListChoice, readListString, withListBack } from "@/lib/listReturn";

type FacultyRow = Record<string, unknown> & FacultyMember;

// Selection checkboxes on this list (header "select all" + every row): a bit larger than
// the shared Checkbox default, with a clear 2px black border and a white fill so an
// unchecked box reads against the white table - slate-500 still blended into the table's
// light background, so this is black instead of just a darker gray. Applied via className
// here so the shared Checkbox - used across the app - keeps its default look everywhere else.
const SELECT_CHECKBOX_CLASS =
  "h-5 w-5 border-2 border-black bg-white hover:border-primary [&_svg]:h-3.5 [&_svg]:w-3.5 " +
  "data-[state=checked]:border-primary data-[state=indeterminate]:border-primary " +
  "data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-primary-foreground";

const LIST_PATH = "/hod/faculty";

// The Status dropdown. The stored statuses (Inactive = not working for now, view-only login), and
// Ratified / Non-Ratified, which read the ratification status.
const STATUS_OPTIONS = [
  { key: "ANY", label: "All Statuses" },
  { key: "INTERVIEW_DONE", label: "Interview Done" },
  { key: "ACTIVE", label: "Active" },
  { key: "INACTIVE", label: "Inactive" },
  { key: "RATIFIED", label: "Ratified" },
  { key: "NOT_RATIFIED", label: "Non-Ratified" },
  { key: "RETAINERSHIP", label: "Retainership" },
  { key: "ON_LEAVE", label: "On Leave" },
  { key: "RESIGNED", label: "Resigned" },
  { key: "RETIRED", label: "Retired" },
];
const GENDER_OPTIONS = ["Male", "Female"];
const ALL = "__all";

function matchesStatus(f: FacultyRow, key: string): boolean {
  if (key === "ANY") return true;
  const status = f.status as string | undefined;
  // Nothing picked = faculty working now; the others are listed only when their status (or All Statuses) is picked.
  if (!key) return !status || isFacultyAvailable(status);
  if (key === "RATIFIED") return f.ratificationStatus === "Ratified";
  if (key === "NOT_RATIFIED") return ["Not Ratified", "Attended", "Not Yet Attended"].includes(f.ratificationStatus as string);
  return status === key;
}

function joiningMillis(f: FacultyRow): number {
  return toDate(f.joiningDate as Parameters<typeof toDate>[0])?.getTime() ?? 0;
}

function experienceYears(f: FacultyRow): number {
  return experienceBreakdown(allPreviousExperienceEntries(f.academicProfile), f.joiningDate).total;
}

type SortState = { key: "joining" | "experience"; dir: "desc" | "asc" } | null;

// Off: a dropdown pill - pick a value and it turns blue (on, combined with the other blue ones).
// On: a blue pill showing the choice; touch it to turn that one filter off.
function FilterSelect({ label, allLabel, value, options, onChange }: {
  label: string;
  allLabel: string;
  value: string;
  options: { key: string; label: string }[];
  onChange: (value: string) => void;
}) {
  if (value) {
    return (
      <button
        type="button"
        title={`Turn off ${label} filter`}
        aria-label={`${label}: ${options.find((o) => o.key === value)?.label ?? value} - turn off`}
        onClick={() => onChange("")}
        className="flex h-9 items-center gap-2 rounded-full border border-primary bg-primary px-3 text-sm text-primary-foreground"
      >
        {options.find((o) => o.key === value)?.label ?? value}
        <X className="h-3.5 w-3.5" />
      </button>
    );
  }
  return (
    <Select value="" onValueChange={(v) => onChange(v === ALL ? "" : v)}>
      <SelectTrigger className="h-9 w-auto min-w-[8.5rem] gap-2 rounded-full text-sm" aria-label={label}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{allLabel}</SelectItem>
        {options.map((o) => <SelectItem key={o.key} value={o.key}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

// Up arrow = high to low, down arrow = low to high; clicking the lit arrow again clears the sort.
function SortPill({ label, active, onChange }: { label: string; active: "desc" | "asc" | null; onChange: (dir: "desc" | "asc" | null) => void }) {
  const arrow = (dir: "desc" | "asc", Icon: typeof ArrowUp, title: string) => (
    <button
      type="button"
      title={title}
      aria-label={`${label}: ${title}`}
      aria-pressed={active === dir}
      onClick={() => onChange(active === dir ? null : dir)}
      className={`rounded p-0.5 transition-colors ${active === dir ? "bg-white text-primary" : active ? "text-primary-foreground/80 hover:bg-white/20" : "text-muted-foreground hover:bg-muted"}`}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
  return (
    <div className={`flex h-9 items-center gap-1.5 rounded-full border px-3 text-sm ${active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background"}`}>
      <span>{label}</span>
      {arrow("desc", ArrowUp, "High to low")}
      {arrow("asc", ArrowDown, "Low to high")}
    </div>
  );
}

function HODFacultyContent() {
  const router = useRouter();
  // Settings > Website Display Name > "Faculty lists": the list shows each person's Display Name (display only).
  const { nameFor } = useFacultyDisplayNames();
  const shownName = (row: { id?: unknown; userUid?: unknown } & Parameters<typeof facultyDisplayName>[0]) =>
    nameFor("facultyLists", { facultyId: row.id as string | undefined, uid: row.userUid as string | undefined }, facultyDisplayName(row));
  const pathname = usePathname();
  // The status tab and department chip this register was showing when a profile
  // was opened from it, or when the page was refreshed - read once, on arrival;
  // the page then mirrors them back into the URL (listUrl below).
  const searchParams = useSearchParams();
  const [restored] = useState(() => ({
    status: readListChoice(searchParams, "status", STATUS_OPTIONS.map((t) => t.key), ""),
    department: readListString(searchParams, "department", ""),
  }));
  const [faculty, setFaculty] = useState<FacultyRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>(restored.status);
  const [genderFilter, setGenderFilter] = useState("");
  const [qualFilter, setQualFilter] = useState("");
  const [designationFilter, setDesignationFilter] = useState("");
  const [researchFilter, setResearchFilter] = useState("");
  // "desc" = up arrow: most senior first (earliest joining / most experience), "asc" = down arrow: the reverse.
  // Only what the person picked with the arrows. null = nothing picked: the list is then
  // quietly ordered HOD, then Principal, then internal experience (see visibleFaculty), without lighting any arrow.
  const [sort, setSort] = useState<SortState>(null);
  // "" = every department in the roster; otherwise one department's faculty.
  const [deptFilter, setDeptFilter] = useState<string>(restored.department);
  // Export-only selection - when empty, ExportFacultyDialog exports everyone
  // in the register (unchanged default behavior); picking specific rows here
  // narrows it to just those faculty members.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [deleteTarget, setDeleteTarget] = useState<FacultyRow | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [downloadingResumeId, setDownloadingResumeId] = useState<string | null>(null);
  // The row whose Download was clicked - the section picker opens against it,
  // and the actual generation waits until the choice is made.
  const [resumeTarget, setResumeTarget] = useState<FacultyRow | null>(null);
  // The row whose resume is being previewed on screen (before any download).
  const [previewTarget, setPreviewTarget] = useState<FacultyRow | null>(null);
  const [collegeName, setCollegeName] = useState("");
  const [collegeType, setCollegeType] = useState<CollegeType | undefined>(undefined);
  const myDepartments = useMyDepartments();
  const readOnlyAccess = useReadOnlyAccess();
  const [departments, setDepartments] = useState<Department[]>([]);

  useEffect(() => {
    fetch("/api/college/info")
      .then((r) => r.json() as Promise<{ name?: string; type?: CollegeType }>)
      .then((d) => { setCollegeName(d.name ?? ""); setCollegeType(d.type); })
      .catch(() => {});
  }, []);

  // The faculty list below already includes every true sub-department's own
  // faculty rows (see `load`'s comment), each tagged with its own department
  // badge - but nothing on this page previously surfaced WHO runs each
  // sub-department. A parent HOD managing e.g. "Basic Science" (split into
  // "BS Mathematics", "BS Chemistry", ...) needs that at a glance here, not
  // just on the separate Sub-Departments settings page. Mirrors that page's
  // own child-lookup (parentDepartmentId === my department's id) and its
  // `hodName` display (hod/settings/sub-departments/page.tsx).
  useEffect(() => {
    fetchDepartments()
      .then((r) => r.json() as Promise<{ departments?: Department[] }>)
      .then((d) => setDepartments(d.departments ?? []))
      .catch(() => {});
  }, []);

  // Which sub-department's Sub-HOD is being removed - null when no dialog is
  // open. Same meaning as the Principal's Remove HOD on the department faculty
  // page: it clears the assignment, it doesn't touch the person's account.
  const [removingSubHod, setRemovingSubHod] = useState<Department | null>(null);
  const [isRemovingSubHod, setIsRemovingSubHod] = useState(false);

  async function handleRemoveSubHod() {
    if (!removingSubHod) return;
    setIsRemovingSubHod(true);
    try {
      const res = await fetch("/api/college/departments", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        // hodUid/hodName are both on the HOD-permitted field list for a
        // sub-department they own (see the route's HOD allowlist), so this is
        // the same call the Sub-Departments settings page already makes.
        body: JSON.stringify({ deptId: removingSubHod.id, hodUid: "", hodName: "" }),
      });
      invalidateDepartments();
      const json = await res.json() as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to remove Sub-HOD");
      toast({
        variant: "success",
        title: `${removingSubHod.hodName ?? "They"} is no longer Sub-HOD of ${removingSubHod.name}`,
        description: "Their account is unchanged — assign a new Sub-HOD from Sub-Departments.",
      });
      const removedId = removingSubHod.id;
      setRemovingSubHod(null);
      setDepartments((prev) =>
        prev.map((d) => (d.id === removedId ? { ...d, hodUid: undefined, hodName: undefined } : d))
      );
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to remove Sub-HOD" });
    } finally {
      setIsRemovingSubHod(false);
    }
  }

  const subDepartments = useMemo(() => {
    const ownIds = new Set(departments.filter((d) => myDepartments.includes(d.name)).map((d) => d.id));
    if (ownIds.size === 0) return [];
    return departments
      .filter((d) => d.parentDepartmentId && ownIds.has(d.parentDepartmentId))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [departments, myDepartments]);

  // A Sub-HOD's login (Department.hodUid, role "HOD" on their own `users`
  // doc) is never guaranteed to have a real facultyMembers record - no
  // HOD-creation flow writes one, since "just a normal HOD account, no
  // separate role" only ever touches `users`/`systemUsers` (see
  // CreateHodDialog/POST /api/college/users). Fetched independently of the
  // status-filterable `faculty` state above (unfiltered, status-agnostic) so
  // a Sub-HOD whose own record happens to be e.g. "On Leave" doesn't wrongly
  // look unlinked just because the current status pill filters it out.
  const [allFacultyForHodLookup, setAllFacultyForHodLookup] = useState<FacultyRow[]>([]);
  useEffect(() => {
    fetch("/api/college/faculty")
      .then((r) => r.json() as Promise<{ faculty?: FacultyRow[] }>)
      .then((d) => setAllFacultyForHodLookup(d.faculty ?? []))
      .catch(() => {});
  }, []);
  const facultyIdByUserUid = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of allFacultyForHodLookup) {
      const uid = f.userUid as string | undefined;
      if (uid) map.set(uid, f.id as string);
    }
    return map;
  }, [allFacultyForHodLookup]);

  async function load() {
    setIsLoading(true);
    try {
      // Default (unscoped) roster: a parent HOD runs their whole real
      // department tree, so true sub-departments' faculty belong here too -
      // but never a grouped/managed "core" branch's (CSE, IT, ...): unlike
      // Sections/Teaching Assignments (canHodEditDepartment), a managed
      // branch's actual faculty roster stays that branch's own business, for
      // the sub-HOD who coordinates it and the main HOD alike (see
      // canHodManageFacultyDepartment, lib/departments/scope.ts). Each row's
      // own department badge (below) keeps it clear which one a given
      // faculty member actually belongs to.
      // Every status is fetched; the Status dropdown filters on this page.
      const params = new URLSearchParams();
      params.set("withSeats", "1");
      const res = await fetch(`/api/college/faculty?${params.toString()}`);
      const data = await res.json() as { faculty: FacultyRow[] };
      setFaculty(data.faculty ?? []);
    } catch {
      toast({ variant: "destructive", title: "Unable to load faculty" });
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    // Awaited in a wrapper so the loader's setState calls aren't reachable
    // synchronously from the effect body (react-hooks/set-state-in-effect).
    void (async () => {
        await load();
    })();
  }, []);

  // Changing a filter changes which rows are shown - a stale selection would
  // otherwise silently export rows no longer even shown.
  // Every filter is its own switch: a blue one is on and they stack with each other; touch a blue
  // one again to turn just that one off.
  function clearFilters() {
    setStatusFilter("");
    setGenderFilter("");
    setQualFilter("");
    setDesignationFilter("");
    setResearchFilter("");
    setSort(null);
  }

  function changeFilter(kind: "status" | "gender" | "qual" | "designation" | "research" | "sort", value: string | SortState) {
    if (kind === "status") setStatusFilter(value as string);
    else if (kind === "gender") setGenderFilter(value as string);
    else if (kind === "qual") setQualFilter(value as string);
    else if (kind === "designation") setDesignationFilter(value as string);
    else if (kind === "research") setResearchFilter(value as string);
    else setSort(value as SortState);
    setSelectedIds(new Set());
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      const res = await fetch(`/api/college/faculty/${deleteTarget.id}`, { method: "DELETE" });
      const json = await res.json().catch(() => ({})) as { error?: string };
      if (!res.ok) {
        // The API already explains exactly why (e.g. "still has active
        // teaching assignments or timetable slots" - 409) - surface that
        // instead of a blanket "failed" message that hides the real reason.
        toast({ variant: "destructive", title: "Unable to delete faculty record", description: json.error });
        return;
      }
      toast({ variant: "success", title: `${facultyDisplayName(deleteTarget)} removed from faculty register` });
      setDeleteTarget(null);
      setSelectedIds((prev) => {
        if (!prev.has(deleteTarget.id as string)) return prev;
        const next = new Set(prev);
        next.delete(deleteTarget.id as string);
        return next;
      });
      void load();
    } catch {
      toast({ variant: "destructive", title: "Unable to delete faculty record", description: "Network error. Try again." });
    } finally {
      setIsDeleting(false);
    }
  }

  async function handleDownloadResume(row: FacultyRow, sections: ResumeSectionKey[]) {
    setDownloadingResumeId(row.id as string);
    try {
      await downloadFacultyResume(row, collegeName, sections);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to generate resume" });
    } finally {
      setDownloadingResumeId(null);
      setResumeTarget(null);
    }
  }

  // The register's own URL (status tab + department chip). Kept in the address
  // bar so a refresh or the browser's Back button restores them, and carried to
  // a profile in `?back=` so its Back button returns to the same view.
  const listUrl = buildListUrl(LIST_PATH, { status: statusFilter, department: deptFilter });
  useListUrlSync(listUrl, LIST_PATH);

  // Departments present in the roster - shown as filter chips once the register
  // spans more than one (an HOD of several departments, or one with
  // sub-departments), so their faculty aren't lumped into a single list.
  const qualificationOptions = useMemo(() => {
    const byKey = new Map<string, string>();
    for (const f of faculty) {
      const q = (f.highestQualification as string | undefined)?.trim();
      if (q && !byKey.has(q.toLowerCase())) byKey.set(q.toLowerCase(), q);
    }
    return Array.from(byKey.values()).sort((a, b) => a.localeCompare(b));
  }, [faculty]);
  const activeQualFilter = qualificationOptions.some((q) => q.toLowerCase() === qualFilter.toLowerCase()) ? qualFilter : "";

  // Only the designations the roster actually holds (stored value -> display label).
  const designationOptions = useMemo(() => {
    const byKey = new Map<string, string>();
    for (const f of faculty) {
      const d = (f.designation as string | undefined)?.trim();
      if (d && !byKey.has(d)) byKey.set(d, DESIGNATION_LABELS[d] ?? d);
    }
    return Array.from(byKey, ([key, label]) => ({ key, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [faculty]);
  const activeDesignationFilter = designationOptions.some((o) => o.key === designationFilter) ? designationFilter : "";

  const filteredFaculty = useMemo(
    () => filterByResearchArea(faculty.filter((f) =>
      matchesStatus(f, statusFilter) &&
      (!genderFilter || f.gender === genderFilter) &&
      (!activeQualFilter || (f.highestQualification as string | undefined)?.trim().toLowerCase() === activeQualFilter.toLowerCase()) &&
      (!activeDesignationFilter || (f.designation as string | undefined)?.trim() === activeDesignationFilter)
    ), researchFilter),
    [faculty, statusFilter, genderFilter, activeQualFilter, activeDesignationFilter, researchFilter]
  );

  const departmentChips = useMemo(() => {
    const counts = new Map<string, number>();
    for (const f of filteredFaculty) {
      const d = (f.department as string | undefined)?.trim();
      if (d) counts.set(d, (counts.get(d) ?? 0) + 1);
    }
    const names = Array.from(counts.keys()).sort((a, b) => a.localeCompare(b));
    return names.map((name) => ({ name, count: counts.get(name) ?? 0 }));
  }, [filteredFaculty]);
  const activeDeptFilter = departmentChips.some((c) => c.name === deptFilter) ? deptFilter : "";
  const filtersApplied = !!statusFilter || !!genderFilter || !!activeQualFilter || !!activeDesignationFilter || researchQueryActive(researchFilter);
  const visibleFaculty = useMemo(() => {
    const rows = activeDeptFilter ? filteredFaculty.filter((f) => (f.department as string | undefined)?.trim() === activeDeptFilter) : filteredFaculty;
    // Nothing picked: HOD, then Principal, then internal experience (lib/faculty/listOrder.ts).
    if (!sort) return [...rows].sort(compareDefaultFacultyOrder);
    const value = sort.key === "joining" ? joiningMillis : experienceYears;
    // Up arrow ("desc") = the most senior first for both columns: the most experience, and so the
    // earliest Date of Joining. Down arrow ("asc") is the reverse.
    const sign = (sort.dir === "desc" ? -1 : 1) * (sort.key === "joining" ? -1 : 1);
    // A person with no value (no joining date / no experience) always goes last, in either direction.
    return [...rows].sort((a, b) => {
      const va = value(a), vb = value(b);
      if (!va || !vb) return (va ? 0 : 1) - (vb ? 0 : 1);
      return sign * (va - vb);
    });
  }, [filteredFaculty, activeDeptFilter, sort]);

  const noFilters = !filtersApplied && !sort;

  // Arrange Order: while on, every row of ONE department (the chip picked, or the only department listed) carries a pointer
  // to drag it to another row; each drop saves that department's whole order (PUT /api/college/faculty-order). Needs the
  // unfiltered, unsorted list so the order shown is the order saved, and a department this HOD heads or its sub-departments.
  const [arranging, setArranging] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const arrangeDeptName = activeDeptFilter || (departmentChips.length === 1 ? departmentChips[0].name : "");
  const arrangeDeptId = useMemo(
    () => departments.find((d) => d.name === arrangeDeptName && (myDepartments.includes(d.name) || subDepartments.some((s) => s.id === d.id)))?.id,
    [departments, arrangeDeptName, myDepartments, subDepartments]
  );
  const canArrange = !readOnlyAccess && noFilters && !!arrangeDeptId;
  const isArranging = arranging && canArrange;
  const inArrangeDept = (f: FacultyRow) => (f.department as string | undefined)?.trim() === arrangeDeptName;
  const arrangeIds = useMemo(
    () => visibleFaculty.filter(inArrangeDept).map((f) => f.id as string),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- inArrangeDept only reads arrangeDeptName
    [visibleFaculty, arrangeDeptName]
  );
  const hasCustomOrder = visibleFaculty.some((f) => inArrangeDept(f) && typeof f.orderRank === "number");

  async function putOrder(order: string[]) {
    const res = await fetch("/api/college/faculty-order", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ departmentId: arrangeDeptId, order }),
    });
    const json = await res.json().catch(() => ({})) as { error?: string };
    if (!res.ok) throw new Error(json.error ?? "Unable to save the order");
  }

  function toggleArrange() {
    if (isArranging) { setArranging(false); return; }
    if (!canArrange) {
      toast({ title: "Pick one department first", description: "Clear the filters and sort, and choose a single department, then arrange its order." });
      return;
    }
    setArranging(true);
  }

  async function dropOnRow() {
    const from = dragId, to = overId;
    setDragId(null);
    setOverId(null);
    if (!from || !to || from === to) return;
    await applyOrder(moveToPosition(arrangeIds, from, to));
  }

  // One step up / down: swaps the person with the neighbour in this department's order.
  async function moveStep(id: string, dir: -1 | 1) {
    const i = arrangeIds.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= arrangeIds.length) return;
    await applyOrder(moveToPosition(arrangeIds, id, arrangeIds[j]));
  }

  async function applyOrder(order: string[]) {
    if (order === arrangeIds) return;
    // Shown at once; the save follows, and a failed save reloads the saved order.
    setFaculty((prev) => prev.map((f) => (inArrangeDept(f) ? { ...f, orderRank: order.includes(f.id as string) ? order.indexOf(f.id as string) : order.length } : f)));
    try {
      await putOrder(order);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to save the order" });
      void load();
    }
  }

  async function resetOrder() {
    try {
      await putOrder([]);
      toast({ variant: "success", title: "Order reset to default" });
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to reset the order" });
    }
    void load();
  }

  const arrangeColumn: Column<FacultyRow> = {
    key: "arrange",
    header: "",
    excludeFromCsv: true,
    className: "w-24 !px-2",
    render: (row) => inArrangeDept(row) ? (
      <div className="flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
      <ArrangeHandle
        id={row.id as string}
        name={facultyDisplayName(row)}
        dragging={dragId === row.id}
        over={dragId !== null && overId === row.id && dragId !== row.id}
        onStart={setDragId}
        onOver={setOverId}
        onDrop={() => void dropOnRow()}
        onCancel={() => { setDragId(null); setOverId(null); }}
      />
      {([-1, 1] as const).map((dir) => {
        const idx = arrangeIds.indexOf(row.id as string);
        const disabled = dir === -1 ? idx <= 0 : idx < 0 || idx >= arrangeIds.length - 1;
        const Icon = dir === -1 ? ArrowUp : ArrowDown;
        return (
          <button
            key={dir}
            type="button"
            disabled={disabled}
            aria-label={`Move ${facultyDisplayName(row)} one step ${dir === -1 ? "up" : "down"}`}
            className="rounded p-1.5 text-muted-foreground hover:bg-muted disabled:opacity-30 disabled:hover:bg-transparent"
            onClick={() => void moveStep(row.id as string, dir)}
          >
            <Icon className="h-4 w-4" aria-hidden />
          </button>
        );
      })}
      </div>
    ) : null,
  };

  const allSelected = visibleFaculty.length > 0 && visibleFaculty.every((f) => selectedIds.has(f.id as string));
  const someSelected = visibleFaculty.some((f) => selectedIds.has(f.id as string)) && !allSelected;

  const columns: Column<FacultyRow>[] = [
    {
      key: "select",
      header: (
        <Checkbox
          checked={allSelected ? true : someSelected ? "indeterminate" : false}
          onCheckedChange={(checked) => setSelectedIds(checked ? new Set(visibleFaculty.map((f) => f.id as string)) : new Set())}
          aria-label="Select all faculty"
          className={SELECT_CHECKBOX_CLASS}
        />
      ),
      render: (row) => (
        <div onClick={(e) => e.stopPropagation()}>
          <Checkbox
            checked={selectedIds.has(row.id as string)}
            onCheckedChange={(checked) =>
              setSelectedIds((prev) => {
                const next = new Set(prev);
                if (checked) next.add(row.id as string); else next.delete(row.id as string);
                return next;
              })
            }
            aria-label={`Select ${facultyDisplayName(row)}`}
            className={SELECT_CHECKBOX_CLASS}
          />
        </div>
      ),
    },
    {
      key: "name",
      header: "Faculty Member",
      render: (row) => (
        <div className="flex items-start gap-3 min-w-0">
          <Avatar name={shownName(row)} photoUrl={row.profilePhotoUrl as string | undefined} size="sm" className="mt-0.5" />
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <p className="font-medium leading-tight">{shownName(row)}</p>
              {/* Which department this faculty member actually belongs to -
                  now that the roster spans sub-departments/managed branches
                  too (not just this HOD's own), without this a faculty added
                  under a branch reads as if they belonged to the HOD's own
                  department instead. */}
              <OfficeOnlyBadge row={row} />
              {(row.department as string) && (
                <Badge variant="secondary" className="text-[10px]">{row.department as string}</Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground">{(row.collegeEmail as string) || (row.email as string)}</p>
            <p className="text-xs text-muted-foreground">ID: {row.employeeId as string}</p>
            <JoiningLine row={row} />
          </div>
        </div>
      ),
    },
    {
      key: "designation",
      header: "Designation",
      render: (row) => <FacultyDesignationCell row={row} />,
    },
    {
      key: "joiningDate",
      header: "Date of Joining",
      hideOnMobile: true,
      render: (row) => <JoiningLine row={row} />,
    },
    {
      key: "totalYearsOfExperience",
      header: "Experience",
      hideOnMobile: true,
      render: (row) => <FacultyExperienceCell row={row} />,
    },
    {
      key: "status",
      header: "Status",
      render: (row) => <FacultyStatusCell row={row} />,
    },
    {
      key: "actions",
      header: "",
      render: (row) => (
        <div className="flex items-center gap-1">
          {!(row.userUid as string) && (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-8 p-0 text-blue-600 hover:text-blue-700 hover:bg-blue-50"
              title="Create login account"
              onClick={(e) => { e.stopPropagation(); router.push(withListBack(`/hod/faculty/${row.id}/credentials`, listUrl, LIST_PATH)); }}
            >
              <LogIn className="h-4 w-4" /><span className="sr-only">Set Login</span>
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="h-8 w-8 p-0"
            title="View profile"
            onClick={(e) => { e.stopPropagation(); router.push(withListBack(`/hod/faculty/${row.id}`, listUrl, LIST_PATH)); }}
          >
            <Eye className="h-4 w-4" /><span className="sr-only">View</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 w-8 p-0"
            title="Preview resume"
            onClick={(e) => { e.stopPropagation(); setPreviewTarget(row); }}
          >
            <ScanEye className="h-4 w-4" /><span className="sr-only">Preview resume</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 w-8 p-0"
            title="Download resume PDF"
            loading={downloadingResumeId === (row.id as string)}
            onClick={(e) => { e.stopPropagation(); setResumeTarget(row); }}
          >
            <FileDown className="h-4 w-4" /><span className="sr-only">Download</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 w-8 p-0"
            title="Edit faculty details"
            onClick={(e) => { e.stopPropagation(); router.push(withListBack(`/hod/faculty/${row.id}/edit`, listUrl, LIST_PATH)); }}
          >
            <Pencil className="h-4 w-4" /><span className="sr-only">Edit</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 w-8 p-0 text-destructive hover:text-destructive hover:bg-destructive/10"
            title="Delete faculty record"
            onClick={(e) => { e.stopPropagation(); setDeleteTarget(row); }}
          >
            <Trash2 className="h-4 w-4" /><span className="sr-only">Delete</span>
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Staff Profiles"
        // Names the department chosen in "Working as" (all of them, joined, for a head of several
        // with none picked); "your department" only when no department is known.
        description="Manage and maintain the records of teaching and non-teaching staff belonging to the department."
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" asChild><Link href="/hod/faculty/transfer">Faculty Transfer</Link></Button>
            {selectedIds.size > 0 && (
              <span className="text-xs text-muted-foreground">
                {selectedIds.size} selected
                <Button variant="link" size="sm" className="h-auto p-0 pl-1.5 text-xs" onClick={() => setSelectedIds(new Set())}>
                  Clear
                </Button>
              </span>
            )}
            {!readOnlyAccess && (
              <>
                {isArranging && hasCustomOrder && (
                  <Button variant="ghost" onClick={() => void resetOrder()}>Reset to default</Button>
                )}
                <Button variant={isArranging ? "default" : "outline"} onClick={toggleArrange}>
                  <ListOrdered className="h-4 w-4 mr-2" />{isArranging ? "Done arranging" : "Arrange Order"}
                </Button>
              </>
            )}
            <Button variant="outline" onClick={() => router.push("/hod/faculty/import")}>
              <Upload className="h-4 w-4 mr-2" />Import
            </Button>
            <ExportFacultyDialog
              faculty={selectedIds.size > 0 ? filteredFaculty.filter((f) => selectedIds.has(f.id as string)) : visibleFaculty}
              isSelection={selectedIds.size > 0}
            />
            <Button onClick={() => router.push("/hod/faculty/new")}>
              <UserPlus className="h-4 w-4 mr-2" />Add Faculty
            </Button>
          </div>
        }
      />

      {hasSupportingStaffSplit(collegeType) && (
        <SegmentedTabs
          value={pathname?.startsWith("/hod/supporting-staff") ? "supporting" : "faculty"}
          options={[
            { key: "faculty", label: "Teaching Staff", href: "/hod/faculty" },
            { key: "supporting", label: "Supporting Staff", href: "/hod/supporting-staff" },
          ]}
        />
      )}

      <div className="flex gap-2 flex-wrap items-center">
        <button
          onClick={() => { clearFilters(); setSelectedIds(new Set()); }}
          className={`px-3 py-1.5 rounded-full text-sm border transition-colors ${noFilters ? "bg-primary text-primary-foreground border-primary" : "bg-background border-border hover:bg-muted"}`}>
          All
        </button>
        <FilterSelect
          label="Gender"
          allLabel="All Genders"
          value={genderFilter}
          options={GENDER_OPTIONS.map((g) => ({ key: g, label: g }))}
          onChange={(v) => changeFilter("gender", v)}
        />
        <FilterSelect
          label="Qualification"
          allLabel="All Qualifications"
          value={activeQualFilter}
          options={qualificationOptions.map((q) => ({ key: q, label: q }))}
          onChange={(v) => changeFilter("qual", v)}
        />
        <FilterSelect
          label="Designation"
          allLabel="All Designations"
          value={activeDesignationFilter}
          options={designationOptions}
          onChange={(v) => changeFilter("designation", v)}
        />
        <ResearchAreaFilter faculty={faculty} value={researchFilter} onChange={(v) => changeFilter("research", v)} />
        <SortPill label="Date of Joining" active={sort?.key === "joining" ? sort.dir : null} onChange={(dir) => changeFilter("sort", dir ? { key: "joining", dir } : null)} />
        <SortPill label="Experience" active={sort?.key === "experience" ? sort.dir : null} onChange={(dir) => changeFilter("sort", dir ? { key: "experience", dir } : null)} />
        <FilterSelect
          label="Status"
          allLabel="Active & Retainership"
          value={statusFilter}
          options={STATUS_OPTIONS}
          onChange={(v) => changeFilter("status", v)}
        />
        <LoadButton dirty={false} loading={isLoading} onClick={() => void load()} className="ml-auto" />
      </div>

      {departmentChips.length > 1 && (
        <div className="flex gap-2 flex-wrap items-center">
          <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide mr-1">Department</span>
          {[{ name: "", count: filteredFaculty.length }, ...departmentChips].map((c) => (
            <button key={c.name || "all"} onClick={() => setDeptFilter(c.name)}
              className={`px-3 py-1.5 rounded-full text-sm border transition-colors ${activeDeptFilter === c.name ? "bg-primary text-primary-foreground border-primary" : "bg-background border-border hover:bg-muted"}`}>
              {c.name || "All Departments"} <span className="opacity-70">({c.count})</span>
            </button>
          ))}
        </div>
      )}

      {subDepartments.length > 0 && (
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-1">Sub-Department HODs</p>
            <p className="text-xs text-muted-foreground mb-3">Select a Sub-HOD to view their faculty profile, or complete it if it has not been added.</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {subDepartments.map((d) => {
                const facultyId = d.hodUid ? facultyIdByUserUid.get(d.hodUid) : undefined;
                const href = !d.hodUid
                  ? null
                  : facultyId
                    ? withListBack(`/hod/faculty/${facultyId}`, listUrl, LIST_PATH)
                    : `/hod/faculty/new?linkUid=${encodeURIComponent(d.hodUid)}&department=${encodeURIComponent(d.name)}&name=${encodeURIComponent(d.hodName ?? "")}`;
                const body = (
                  <>
                    <UserCog className="h-4 w-4 text-muted-foreground shrink-0" />
                    <div className="min-w-0">
                      <p className="font-medium truncate">{d.name}</p>
                      {d.hodName
                        ? (
                          <p className="text-muted-foreground text-xs truncate">
                            {d.hodName} · Sub-HOD{href && !facultyId ? " · Complete profile" : ""}
                          </p>
                        )
                        : <p className="text-muted-foreground text-xs italic">No Sub-HOD assigned</p>}
                    </div>
                  </>
                );
                // The border moved out to this wrapper so Remove can sit
                // OUTSIDE the Link - nested inside it, every click would
                // navigate to the profile instead of opening the dialog.
                return (
                  <div
                    key={d.id}
                    className={`flex items-center gap-2 text-sm border rounded-lg px-3 py-2 h-full ${href ? "transition-colors hover:bg-muted/50 hover:border-primary/40" : ""}`}
                  >
                    {href
                      ? <Link href={href} className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">{body}</Link>
                      : <div className="flex items-center gap-2 min-w-0 flex-1">{body}</div>}
                    {d.hodUid && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 shrink-0 text-destructive hover:text-destructive"
                        title={`Remove ${d.hodName ?? "this Sub-HOD"} as Sub-HOD of ${d.name}`}
                        onClick={() => setRemovingSubHod(d)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* While arranging, the row under the pointer is tinted and the dragged one fades (flags set by ArrangeHandle). */}
      <div className={isArranging ? "[&_tr:has([data-over=true])]:bg-primary/10 [&_tr:has([data-dragging=true])]:opacity-40" : undefined}>
      <DataTable
        paginate={!isArranging}
        data={visibleFaculty}
        columns={isArranging ? [arrangeColumn, ...columns] : columns}
        isLoading={isLoading}
        keyExtractor={(r) => r.id as string}
        onRowClick={isArranging ? undefined : (row) => router.push(withListBack(`/hod/faculty/${row.id}`, listUrl, LIST_PATH))}
        searchPlaceholder="Search by name, email, employee ID, role..."
        searchKeys={["legalName", "nameAsPerPan", "email", "employeeId", "specialization", "seatLabels"] as (keyof FacultyRow)[]}
        // A separate historical view (date-range filters over Date of
        // Joining/Resignation/Retirement/Retainership dates), not another
        // Faculty status filter - kept beside the search box via DataTable's
        // own filterComponent slot rather than a tab next to Teaching
        // Faculty/Supporting Staff above, so it doesn't read as a third
        // staff category.
        filterComponent={
          <Button variant="outline" size="sm" onClick={() => router.push(withListBack("/hod/faculty/timeline", listUrl, LIST_PATH))}>
            <History className="h-4 w-4 mr-1" />Faculty Timeline
          </Button>
        }
        emptyTitle="No teaching faculty records yet"
        emptyDescription="Add faculty members to build your department's staff register"
        // Only shown for the "All"/"Active" filters - the button reads as "Add
        // Faculty" generically, so offering it under a status like Resigned or
        // On Leave would wrongly suggest it creates a faculty member already in
        // that status.
        emptyAction={
          (statusFilter === "" || statusFilter === "ACTIVE")
            ? <Button onClick={() => router.push("/hod/faculty/new")}><UserPlus className="h-4 w-4 mr-2" />Add Faculty</Button>
            : undefined
        }
      />
      </div>

      {/* ── Delete Confirm ── */}
      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}
        title="Delete faculty record?"
        description={`This will permanently remove ${facultyDisplayName(deleteTarget) || "this faculty member"} (${(deleteTarget?.employeeId as string) ?? ""}) from the register. This cannot be undone.`}
        confirmLabel="Delete"
        variant="destructive"
        onConfirm={() => void handleDelete()}
        loading={isDeleting}
      />

      {/* ── Remove Sub-HOD Confirm ── */}
      <ConfirmDialog
        open={!!removingSubHod}
        onOpenChange={(open) => { if (!open) setRemovingSubHod(null); }}
        title={`Remove ${removingSubHod?.hodName ?? "this Sub-HOD"} as Sub-HOD?`}
        description={`${removingSubHod?.name ?? "This sub-department"} will have no Sub-HOD until you assign one from Sub-Departments. ${removingSubHod?.hodName ?? "They"} keeps their account and login — only the assignment is removed.`}
        confirmLabel="Remove Sub-HOD"
        variant="destructive"
        onConfirm={() => void handleRemoveSubHod()}
        loading={isRemovingSubHod}
      />

      {/* ── Resume preview ── */}
      {previewTarget && (
        <ResumePreviewDialog
          personName={facultyDisplayName(previewTarget) || "this faculty member"}
          loadHtml={() => previewFacultyResumeHtml(previewTarget, collegeName, DEFAULT_RESUME_SECTIONS)}
          onOpenChange={(o) => { if (!o) setPreviewTarget(null); }}
          onDownload={() => { setResumeTarget(previewTarget); setPreviewTarget(null); }}
        />
      )}

      {/* ── Resume section picker ── */}
      {resumeTarget && (
        <ResumeSectionsDialog
          open
          onOpenChange={(o) => { if (!o) setResumeTarget(null); }}
          personName={facultyDisplayName(resumeTarget) || "this faculty member"}
          downloading={downloadingResumeId === (resumeTarget.id as string)}
          onDownload={(sections) => handleDownloadResume(resumeTarget, sections)}
        />
      )}
    </div>
  );
}

export default function HODFacultyPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-muted-foreground animate-pulse">Loading faculty...</div>}>
      <HODFacultyContent />
    </Suspense>
  );
}
