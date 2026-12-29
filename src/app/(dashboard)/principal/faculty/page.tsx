"use client";

import { useCollegeViewOnly } from "@/hooks/useCollegeViewOnly";
import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { useFacultyListFilters } from "@/components/faculty/FacultyListFilters";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowRightLeft, ArrowUp, Briefcase, Eye, FileDown, History, ListOrdered, ScanEye, LogIn, Pencil, Search, Trash2, Upload, UserPlus, Users, RotateCcw } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Avatar } from "@/components/shared/Avatar";
import { EmptyState } from "@/components/shared/EmptyState";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { ExportFacultyDialog } from "@/components/faculty/ExportFacultyDialog";
import { ResumeSectionsDialog } from "@/components/faculty/ResumeSectionsDialog";
import { ArrangeHandle } from "@/components/faculty/ArrangeHandle";
import { moveToPosition } from "@/lib/faculty/arrangeMove";
import { useReadOnlyAccess } from "@/hooks/useReadOnlyAccess";
import { UNIVERSITY_ADMINISTRATION } from "@/lib/departments/universityAdministration";
import { PeopleNotOnRoster } from "@/components/roles/PeopleNotOnRoster";
import {
  FacultyDesignationCell,
  FacultyExperienceCell,
  FacultyStatusCell,
  JoiningLine,
  OfficeOnlyBadge,
  type FacultyListRow,
} from "@/components/faculty/facultyListCells";
import { toast } from "@/hooks/useToast";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { useFacultyDisplayNames } from "@/hooks/useFacultyDisplayNames";
import { withReturnTo } from "@/lib/faculty/returnTo";
import { downloadFacultyResume, previewFacultyResumeHtml } from "@/lib/faculty/downloadFacultyResume";
import { ResumePreviewDialog } from "@/components/faculty/ResumePreviewDialog";
import { DEFAULT_RESUME_SECTIONS } from "@/lib/pdf/resumeSections";
import type { ResumeSectionKey } from "@/lib/pdf/resumeSections";
import type { CollegeType, Department, FacultyMember, FacultyStatus } from "@/types";

const SELECT_CHECKBOX_CLASS =
  "h-5 w-5 border-2 border-slate-500 bg-white hover:border-primary [&_svg]:h-3.5 [&_svg]:w-3.5 " +
  "data-[state=checked]:border-primary data-[state=indeterminate]:border-primary " +
  "data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-primary-foreground";

const ALL_DEPTS = "__ALL__";
const ALL_STATUS = "__ALL__";
// Active and Retainership - the list as it opens.
const AVAILABLE = "__AVAILABLE__";

const STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: ALL_STATUS, label: "ALL Status" },
  { value: AVAILABLE, label: "Active" },
  { value: "INTERVIEW_DONE", label: "Interview Done" },
  { value: "RETAINERSHIP", label: "Retainership" },
  { value: "ON_LEAVE", label: "On Leave" },
  { value: "RESIGNED", label: "Resigned" },
  { value: "RETIRED", label: "Retired" },
  { value: "INACTIVE", label: "Inactive" },
];


type FacultyRow = FacultyListRow;

function PrincipalFacultyContent() {
  const router = useRouter();
  // Settings > Website Display Name > "Faculty lists": the list shows each person's Display Name (display only).
  const { nameFor } = useFacultyDisplayNames();
  const shownName = (row: { id?: unknown; userUid?: unknown } & Parameters<typeof facultyDisplayName>[0]) =>
    nameFor("facultyLists", { facultyId: row.id as string | undefined, uid: row.userUid as string | undefined }, facultyDisplayName(row));
  const searchParams = useSearchParams();

  // The College Office reads the register (view, resume, export) - no login, edit, delete, import or add.
  const viewOnly = useCollegeViewOnly();
  const readOnlyAccess = useReadOnlyAccess();
  // Filters state
  const [selectedDept, setSelectedDept] = useState<string>(searchParams.get("department") || ALL_DEPTS);
  const [selectedStatus, setSelectedStatus] = useState<string>(searchParams.get("status") || AVAILABLE);

  // Loaded data state
  const [faculty, setFaculty] = useState<FacultyRow[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);

  // Selection & Actions state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deleteTarget, setDeleteTarget] = useState<FacultyRow | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [resumeTarget, setResumeTarget] = useState<FacultyRow | null>(null);
  const [downloadingResumeId, setDownloadingResumeId] = useState<string | null>(null);
  // The row whose resume is being previewed on screen (before any download).
  const [previewTarget, setPreviewTarget] = useState<FacultyRow | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  useEffect(() => () => { abortControllerRef.current?.abort(); }, []);

  // Fetch departments list
  const { data: departments = [], isLoading: isDeptsLoading } = useQuery({
    queryKey: ["principal-faculty-departments"],
    queryFn: () =>
      fetchDepartments()
        .then((r) => r.json() as Promise<{ departments: Department[] }>)
        .then((d) => d.departments ?? []),
  });

  // College info for resume export
  const { data: collegeInfo } = useQuery({
    queryKey: ["college-info"],
    queryFn: () =>
      fetch("/api/college/info")
        .then((r) => r.json() as Promise<{ name?: string; type?: CollegeType }>)
        .then((d) => ({ name: d.name ?? "", type: d.type })),
  });
  const collegeName = collegeInfo?.name ?? "";

  // Build department options with hierarchy (parent -> sub-departments)
  const departmentOptions = useMemo(() => {
    const topLevel = departments.filter((d) => !d.parentDepartmentId);
    const options: { value: string; label: string; isChild?: boolean }[] = [];

    for (const parent of topLevel) {
      options.push({ value: parent.name, label: `${parent.name} (${parent.code})` });
      const children = departments.filter((d) => d.parentDepartmentId === parent.id);
      for (const child of children) {
        options.push({ value: child.name, label: `↳ ${child.name} (${child.code})`, isChild: true });
      }
    }

    const orphans = departments.filter((d) => d.parentDepartmentId && !departments.some((p) => p.id === d.parentDepartmentId));
    for (const orphan of orphans) {
      options.push({ value: orphan.name, label: `${orphan.name} (${orphan.code})` });
    }
    options.push({ value: UNIVERSITY_ADMINISTRATION.name, label: UNIVERSITY_ADMINISTRATION.name });

    return options;
  }, [departments]);

  // The filters the table was actually loaded with (not the dropdowns, which
  // may have been changed since without pressing Load). The register's own URL
  // is rebuilt from these so Back from a profile / edit page restores the same
  // list, and every row link carries it in `?from=`.
  const [loadedFilters, setLoadedFilters] = useState<{ dept: string; status: string } | null>(null);
  const listUrl = useMemo(() => {
    if (!loadedFilters) return "/principal/faculty";
    const p = new URLSearchParams();
    p.set("load", "1");
    if (loadedFilters.dept !== ALL_DEPTS) p.set("department", loadedFilters.dept);
    if (loadedFilters.status !== AVAILABLE) p.set("status", loadedFilters.status);
    return `/principal/faculty?${p.toString()}`;
  }, [loadedFilters]);

  // Keep the address bar in step with what is loaded (no navigation, no reload).
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!loadedFilters || window.location.pathname !== "/principal/faculty") return;
    const current = window.location.pathname + window.location.search;
    if (current !== listUrl) window.history.replaceState(window.history.state, "", listUrl);
  }, [listUrl, loadedFilters]);

  // Load faculty with current filters
  const handleLoad = useCallback(async (dept = selectedDept, status = selectedStatus) => {
    abortControllerRef.current?.abort();
    const ctrl = new AbortController();
    abortControllerRef.current = ctrl;

    setIsLoading(true);
    try {
      const params = new URLSearchParams();
      if (dept && dept !== ALL_DEPTS) params.set("department", dept);
      if (status === AVAILABLE) params.set("availableOnly", "true");
      else if (status && status !== ALL_STATUS) params.set("status", status);
      params.set("withSeats", "1");

      const res = await fetch(`/api/college/faculty?${params.toString()}`, { signal: ctrl.signal });
      const data = await res.json() as { faculty?: FacultyRow[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to load faculty");

      setFaculty(data.faculty ?? []);
      setHasLoaded(true);
      setSelectedIds(new Set());
      setLoadedFilters({ dept, status });
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return;
      toast({
        variant: "destructive",
        title: "Unable to load faculty",
        description: err instanceof Error ? err.message : "Network error - try again",
      });
    } finally {
      setIsLoading(false);
    }
  }, [selectedDept, selectedStatus]);

  // Auto-load once on arrival when the URL carries filters (a deep link, or Back
  // from a profile page). Mount-only: re-running on every filter change would
  // snap the dropdowns back to the URL while the user is picking.
  useEffect(() => {
    const deptParam = searchParams.get("department");
    const statusParam = searchParams.get("status");
    if (deptParam || statusParam || searchParams.get("load")) {
      const d = deptParam || ALL_DEPTS;
      const s = statusParam || AVAILABLE;
      setSelectedDept(d);
      setSelectedStatus(s);
      void handleLoad(d, s);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleReset() {
    setSelectedDept(ALL_DEPTS);
    setSelectedStatus(AVAILABLE);
    setLoadedFilters(null);
    if (window.location.pathname === "/principal/faculty") window.history.replaceState(window.history.state, "", "/principal/faculty");
    setFaculty([]);
    setArranging(false);
    setHasLoaded(false);
    setSelectedIds(new Set());
  }

  // Find department ID for a row to form links
  function getDeptIdForRow(row: FacultyRow): string {
    const match = departments.find((d) => d.name === row.department);
    return match?.id ?? "all";
  }

  // Gender / Qualification / Designation / Status filters and the joining / experience sorts, same as the HOD register.
  const { rows: displayedFaculty, bar: filterBar, filtersApplied } = useFacultyListFilters(faculty, { showStatus: false });

  // Arrange Order (same as the HOD's Staff Profiles page): while on, every row of ONE department carries a pointer to drag it
  // to another row, plus up / down arrows; each move saves that department's whole order (PUT /api/college/faculty-order),
  // which is the one order everybody's list of that department follows. It needs the department's complete list in its
  // own order - one department loaded (or the only one in the list), Status = ALL Status, and none of the filters / sorts
  // on - so the order shown is the order saved.
  const [arranging, setArranging] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const loadedDepartmentNames = useMemo(
    () => Array.from(new Set(faculty.map((f) => String(f.department ?? "").trim()).filter(Boolean))),
    [faculty]
  );
  const arrangeDeptName = loadedFilters && loadedFilters.dept !== ALL_DEPTS ? loadedFilters.dept : loadedDepartmentNames.length === 1 ? loadedDepartmentNames[0] : "";
  const arrangeDeptId = departments.find((d) => d.name === arrangeDeptName)?.id;
  const canArrange = !viewOnly && !readOnlyAccess && hasLoaded && !filtersApplied && (loadedFilters?.status === ALL_STATUS || loadedFilters?.status === AVAILABLE) && !!arrangeDeptId;
  const isArranging = arranging && canArrange;
  const inArrangeDept = (f: FacultyRow) => String(f.department ?? "").trim() === arrangeDeptName;
  const arrangeIds = useMemo(
    () => displayedFaculty.filter(inArrangeDept).map((f) => f.id as string),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- inArrangeDept only reads arrangeDeptName
    [displayedFaculty, arrangeDeptName]
  );
  const hasCustomOrder = displayedFaculty.some((f) => inArrangeDept(f) && typeof f.orderRank === "number");

  async function putOrder(order: string[]) {
    const res = await fetch("/api/college/faculty-order", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ departmentId: arrangeDeptId, order }),
    });
    const json = await res.json().catch(() => ({})) as { error?: string };
    if (!res.ok) throw new Error(json.error ?? "Unable to save the order");
  }

  function reloadLoaded() {
    if (loadedFilters) void handleLoad(loadedFilters.dept, loadedFilters.status);
  }

  function toggleArrange() {
    if (isArranging) { setArranging(false); return; }
    if (!canArrange) {
      const why = filtersApplied
        ? "Clear the filters and sort above (press All), then arrange the order."
        : loadedFilters?.status !== ALL_STATUS && loadedFilters?.status !== AVAILABLE
          ? "Load the department with Status set to Active, then arrange the order."
          : "Choose a single department and click Load, then arrange its order.";
      toast({ title: "Arrange one department's full list", description: why });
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
      reloadLoaded();
    }
  }

  async function resetOrder() {
    try {
      await putOrder([]);
      toast({ variant: "success", title: "Order reset to default" });
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to reset the order" });
    }
    reloadLoaded();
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
          name={shownName(row)}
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
              aria-label={`Move ${shownName(row)} one step ${dir === -1 ? "up" : "down"}`}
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

  // Selection
  const allSelected = displayedFaculty.length > 0 && displayedFaculty.every((f) => selectedIds.has(f.id as string));
  const someSelected = displayedFaculty.some((f) => selectedIds.has(f.id as string)) && !allSelected;
  const selectedFaculty = useMemo(() => faculty.filter((f) => selectedIds.has(f.id as string)), [faculty, selectedIds]);

  // Delete faculty handler
  async function handleDelete() {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      const res = await fetch(`/api/college/faculty/${deleteTarget.id}`, { method: "DELETE" });
      const json = await res.json().catch(() => ({})) as { error?: string };
      if (!res.ok) {
        toast({ variant: "destructive", title: "Unable to delete faculty record", description: json.error });
        return;
      }
      toast({ variant: "success", title: `${facultyDisplayName(deleteTarget)} removed from faculty register` });
      const deletedId = deleteTarget.id as string;
      setDeleteTarget(null);
      setSelectedIds((prev) => {
        if (!prev.has(deletedId)) return prev;
        const next = new Set(prev);
        next.delete(deletedId);
        return next;
      });
      setFaculty((prev) => prev.filter((f) => f.id !== deletedId));
    } catch {
      toast({ variant: "destructive", title: "Unable to delete faculty record", description: "Network error. Try again." });
    } finally {
      setIsDeleting(false);
    }
  }

  // Resume download handler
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

  const columns: Column<FacultyRow>[] = [
    {
      key: "select",
      header: (
        <Checkbox
          checked={allSelected ? true : someSelected ? "indeterminate" : false}
          onCheckedChange={(checked) => setSelectedIds(checked ? new Set(displayedFaculty.map((f) => f.id as string)) : new Set())}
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
      className: "whitespace-normal min-w-[13rem]",
      render: (row) => (
        <div className="flex items-start gap-3 min-w-0">
          <Avatar name={shownName(row)} photoUrl={row.profilePhotoUrl} size="sm" className="mt-0.5" />
          <div className="space-y-0.5 min-w-0">
            <p className="font-medium leading-tight">{shownName(row)}</p>
            <OfficeOnlyBadge row={row} />
            <p className="text-xs text-muted-foreground">ID: {row.employeeId || "-"}</p>
            <JoiningLine row={row} />
          </div>
        </div>
      ),
    },
    {
      key: "designation",
      header: "Designation",
      className: "whitespace-normal min-w-[9rem]",
      render: (row) => <FacultyDesignationCell row={row} />,
    },
    {
      key: "department",
      header: "Department",
      hideOnMobile: true,
      className: "whitespace-normal min-w-[8rem]",
      render: (row) => (
        <Badge variant="outline" className="font-normal text-xs">
          {row.department || "Unassigned"}
        </Badge>
      ),
    },
    {
      key: "joiningDate",
      header: "Date of Joining",
      hideOnMobile: true,
      className: "whitespace-normal min-w-[7rem]",
      render: (row) => <JoiningLine row={row} />,
    },
    {
      key: "totalYearsOfExperience",
      header: "Experience",
      hideOnMobile: true,
      render: (row) => <FacultyExperienceCell row={row} />,
    },
    {
      key: "email",
      header: "Contact",
      hideOnMobile: true,
      className: "whitespace-normal min-w-[8rem]",
      render: (row) => (
        <div className="space-y-0.5">
          <p className="text-xs break-all">{row.collegeEmail || row.email || "-"}</p>
          {row.mobileNo && <p className="text-xs text-muted-foreground">{row.mobileNo}</p>}
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => <FacultyStatusCell row={row} />,
    },
    {
      key: "actions",
      header: "",
      className: "whitespace-nowrap w-[130px]",
      render: (row) => {
        const dId = getDeptIdForRow(row);
        return (
          <div className="flex items-center gap-1">
            {!row.userUid && !viewOnly && (
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0 text-blue-600 hover:text-blue-700 hover:bg-blue-50"
                title="Create login account"
                onClick={(e) => {
                  e.stopPropagation();
                  router.push(withReturnTo(`/principal/faculty/${dId}/${row.id}/credentials`, listUrl));
                }}
              >
                <LogIn className="h-4 w-4" />
                <span className="sr-only">Set Login</span>
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-8 p-0"
              title="View profile"
              onClick={(e) => {
                e.stopPropagation();
                router.push(withReturnTo(`/principal/faculty/${dId}/${row.id}`, listUrl));
              }}
            >
              <Eye className="h-4 w-4" />
              <span className="sr-only">View</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-8 p-0"
              title="Preview resume"
              onClick={(e) => { e.stopPropagation(); setPreviewTarget(row); }}
            >
              <ScanEye className="h-4 w-4" />
              <span className="sr-only">Preview resume</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-8 p-0"
              title="Download resume PDF"
              loading={downloadingResumeId === (row.id as string)}
              onClick={(e) => {
                e.stopPropagation();
                setResumeTarget(row);
              }}
            >
              <FileDown className="h-4 w-4" />
              <span className="sr-only">Download</span>
            </Button>
            {!viewOnly && <Button
              variant="ghost"
              size="sm"
              className="h-8 w-8 p-0"
              title="Edit faculty details"
              onClick={(e) => {
                e.stopPropagation();
                router.push(withReturnTo(`/principal/faculty/${dId}/${row.id}/edit`, listUrl));
              }}
            >
              <Pencil className="h-4 w-4" />
              <span className="sr-only">Edit</span>
            </Button>}
            {!viewOnly && <Button
              variant="ghost"
              size="sm"
              className="h-8 w-8 p-0 text-destructive hover:text-destructive hover:bg-destructive/10"
              title="Delete faculty record"
              onClick={(e) => {
                e.stopPropagation();
                setDeleteTarget(row);
              }}
            >
              <Trash2 className="h-4 w-4" />
              <span className="sr-only">Delete</span>
            </Button>}
          </div>
        );
      },
    },
  ];

  const deptLabel = selectedDept === ALL_DEPTS ? "All Departments" : selectedDept;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Staff Profiles"
        actions={
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:justify-end">
            {selectedIds.size > 0 && (
              <span className="text-xs text-muted-foreground mr-1">
                {selectedIds.size} selected
                <Button variant="link" size="sm" className="h-auto p-0 pl-1.5 text-xs" onClick={() => setSelectedIds(new Set())}>
                  Clear
                </Button>
              </span>
            )}
            {hasLoaded && !viewOnly && !readOnlyAccess && faculty.length > 0 && (
              <>
                {isArranging && hasCustomOrder && (
                  <Button variant="ghost" onClick={() => void resetOrder()}>Reset to default</Button>
                )}
                <Button variant={isArranging ? "default" : "outline"} onClick={toggleArrange}>
                  <ListOrdered className="h-4 w-4 mr-2" />{isArranging ? "Done arranging" : "Arrange Order"}
                </Button>
              </>
            )}
            <Button variant="outline" onClick={() => router.push("/principal/faculty/timeline")}>
              <History className="h-4 w-4 mr-1.5" />Faculty Timeline
            </Button>
            {/* Office-Only Faculty (lib/faculty/officeOnly.ts): the College Office's own page, or the Principal's / VP's. */}
            <Button variant="outline" onClick={() => router.push(viewOnly ? "/college-office/faculty/office-only" : "/principal/faculty/office-only")}>
              <Briefcase className="h-4 w-4 mr-1.5" />Office-Only Faculty
            </Button>
            <Button variant="outline" onClick={() => router.push(viewOnly ? "/college-office/faculty/transfer" : "/principal/faculty/transfer")}>
              <ArrowRightLeft className="h-4 w-4 mr-1.5" />Transfer Faculty
            </Button>
            {hasLoaded && faculty.length > 0 && (
              <ExportFacultyDialog
                faculty={selectedFaculty.length > 0 ? selectedFaculty : displayedFaculty}
                isSelection={selectedFaculty.length > 0}
              />
            )}
            {!viewOnly && (
              <>
                <Button variant="outline" onClick={() => router.push("/principal/faculty/import")}>
                  <Upload className="h-4 w-4 mr-2" />Import
                </Button>
                <Button onClick={() => router.push("/principal/faculty/new")}>
                  <UserPlus className="h-4 w-4 mr-2" />Add Faculty
                </Button>
              </>
            )}
          </div>
        }
      />

      <SegmentedTabs
        value="faculty"
        options={[
          { key: "faculty", label: "Teaching Staff", href: "/principal/faculty" },
          { key: "supporting", label: "Supporting Staff", href: "/principal/faculty/supporting-staff" },
          { key: "staff", label: "Other Staffs", href: "/principal/faculty/staff" },
        ]}
      />

      {!viewOnly && <PeopleNotOnRoster departments={departments} />}

      {/* Filter and Load Control Bar */}
      <Card className="shadow-xs border-border/80">
        <CardContent className="p-4 sm:p-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:gap-4 flex-wrap">
              {/* Department Filter */}
              <div className="flex flex-col gap-1.5 min-w-[240px]">
                <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Department
                </Label>
                <Select value={selectedDept} onValueChange={setSelectedDept} disabled={isDeptsLoading}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder={isDeptsLoading ? "Loading departments..." : "Select Department"} />
                  </SelectTrigger>
                  <SelectContent className="max-h-[320px]">
                    <SelectItem value={ALL_DEPTS} className="font-semibold text-primary">
                      ALL Departments
                    </SelectItem>
                    {departmentOptions.map((opt) => (
                      <SelectItem
                        key={opt.value}
                        value={opt.value}
                        className={opt.isChild ? "pl-6 text-muted-foreground text-xs" : "font-medium"}
                      >
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Status Filter */}
              <div className="flex flex-col gap-1.5 min-w-[180px]">
                <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Status
                </Label>
                <Select value={selectedStatus} onValueChange={setSelectedStatus}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select Status" />
                  </SelectTrigger>
                  <SelectContent>
                    {STATUS_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Load Button */}
              <div className="flex items-center gap-2 pt-1 sm:pt-0">
                <Button
                  onClick={() => void handleLoad(selectedDept, selectedStatus)}
                  loading={isLoading}
                  className="min-w-[110px]"
                >
                  <Search className="h-4 w-4 mr-2" />
                  Load
                </Button>
                {hasLoaded && (
                  <Button variant="outline" size="sm" onClick={handleReset} title="Reset filters">
                    <RotateCcw className="h-3.5 w-3.5 mr-1" />
                    Reset
                  </Button>
                )}
              </div>
            </div>

            {/* Helper status text on right */}
            <div className="text-xs text-muted-foreground self-start lg:self-end">
              {hasLoaded ? (
                <span>
                  Showing <strong className="text-foreground font-semibold">{displayedFaculty.length}</strong> faculty
                  {selectedDept === ALL_DEPTS ? " across all departments" : ` in ${deptLabel}`}
                  {selectedStatus !== ALL_STATUS ? ` (${STATUS_OPTIONS.find((o) => o.value === selectedStatus)?.label.toLowerCase()})` : ""}
                </span>
              ) : (
                <span>Select a department (or <strong>ALL</strong>) and click <strong>Load</strong></span>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Main Table or Not-loaded Prompt */}
      {!hasLoaded ? (
        <Card className="border-dashed">
          <CardContent className="py-14 text-center space-y-4">
            <div className="mx-auto w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center text-primary">
              <Users className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <h3 className="font-semibold text-base">Select Filters and Load Faculty</h3>
              <p className="text-sm text-muted-foreground max-w-md mx-auto">
                Choose a department (or leave it as <strong>ALL</strong>) to view the faculty register. Click Load to retrieve records.
              </p>
            </div>
            <div className="pt-2">
              <Button onClick={() => void handleLoad(ALL_DEPTS, AVAILABLE)} loading={isLoading}>
                <Users className="h-4 w-4 mr-2" />
                Load All Faculty
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {filterBar}

          <div className={isArranging ? "[&_tr:has([data-over=true])]:bg-primary/10 [&_tr:has([data-dragging=true])]:opacity-40" : undefined}>
          <DataTable
            data={displayedFaculty}
            columns={isArranging ? [arrangeColumn, ...columns] : columns}
            isLoading={isLoading}
            keyExtractor={(r) => r.id as string}
            paginate={!isArranging}
            defaultPageSize={20}
            searchPlaceholder="Search by name, employee ID, email, designation, role, or department..."
            searchKeys={["name", "legalName", "email", "collegeEmail", "employeeId", "designation", "department", "mobileNo", "seatLabels"] as (keyof FacultyRow)[]}
            onRowClick={isArranging ? undefined : (row) => router.push(withReturnTo(`/principal/faculty/${getDeptIdForRow(row)}/${row.id}`, listUrl))}
            emptyTitle="No faculty found"
            emptyDescription={`No faculty records found in ${deptLabel}.`}
            emptyAction={viewOnly ? undefined : (
              <Button onClick={() => router.push("/principal/faculty/new")}>
                <UserPlus className="h-4 w-4 mr-2" />
                Add Faculty
              </Button>
            )}
          />
          </div>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}
        title={`Delete ${facultyDisplayName(deleteTarget)}?`}
        description={`This will permanently remove ${facultyDisplayName(deleteTarget)} from the faculty register. If they have active teaching assignments or timetable slots, the deletion will be prevented.`}
        confirmLabel="Delete Faculty"
        variant="destructive"
        onConfirm={() => void handleDelete()}
        loading={isDeleting}
      />

      {/* Resume preview */}
      {previewTarget && (
        <ResumePreviewDialog
          personName={facultyDisplayName(previewTarget) || "this faculty member"}
          loadHtml={() => previewFacultyResumeHtml(previewTarget, collegeName, DEFAULT_RESUME_SECTIONS)}
          onOpenChange={(o) => { if (!o) setPreviewTarget(null); }}
          onDownload={() => { setResumeTarget(previewTarget); setPreviewTarget(null); }}
        />
      )}

      {/* Resume Section Picker Dialog */}
      <ResumeSectionsDialog
        personName={facultyDisplayName(resumeTarget)}
        open={!!resumeTarget}
        onOpenChange={(open) => { if (!open) setResumeTarget(null); }}
        onDownload={(sections) => {
          if (resumeTarget) void handleDownloadResume(resumeTarget, sections);
        }}
        downloading={!!downloadingResumeId}
      />
    </div>
  );
}

export default function PrincipalFacultyPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-muted-foreground animate-pulse">Loading faculty register...</div>}>
      <PrincipalFacultyContent />
    </Suspense>
  );
}
