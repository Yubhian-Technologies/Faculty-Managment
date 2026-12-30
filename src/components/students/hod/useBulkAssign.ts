import { useMemo, useState } from "react";
import { toast } from "@/hooks/useToast";
import { disambiguateSectionLabels } from "@/lib/sections/sectionLabel";
import { sectionsAcceptingAll } from "@/lib/students/sectionMove";
import type { Department } from "@/types";
import type { BulkMode, BulkPlan, SectionRow, StudentRow } from "./types";

/** Ticked students (kept across pages) and the bulk Move / Assign / Unassign on them. */
export function useBulkAssign({ filterQuery, matchesFilters, managedSections, departments, rollFrom, rollTo, reload }: {
  filterQuery: () => URLSearchParams; matchesFilters: (s: StudentRow) => boolean; managedSections: SectionRow[];
  departments: Department[]; rollFrom: string; rollTo: string; reload: () => Promise<void>;
}) {
  // Manual multi-select Move / Assign / Unassign. Selection is tracked by id
  // (with the row it was ticked from - the list is paged, so the row may not be
  // on screen any more) but only ever ACTED ON through the rows matching the
  // current filters (selectedStudents below), so a row hidden by a filter can
  // never be moved by accident.
  const [selectedRows, setSelectedRows] = useState<Map<string, StudentRow>>(new Map());
  const selectedIds = useMemo(() => new Set(selectedRows.keys()), [selectedRows]);
  const [bulkMode, setBulkMode] = useState<BulkMode | null>(null);
  const [bulkSectionId, setBulkSectionId] = useState("");
  const [bulkPlan, setBulkPlan] = useState<BulkPlan | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isBulkApplying, setIsBulkApplying] = useState(false);
  const [isSelecting, setIsSelecting] = useState(false);

  // ── Manual multi-select ────────────────────────────────────────────────
  // What's ticked AND visible right now - the only students any bulk action
  // touches.
  const selectedStudents = useMemo(
    () => Array.from(selectedRows.values()).filter(matchesFilters),
    [selectedRows, matchesFilters]
  );
  const selectedYears = useMemo(() => Array.from(new Set(selectedStudents.map((s) => s.year))), [selectedStudents]);
  const selectedPlacedCount = selectedStudents.filter((s) => s.section).length;
  // "12 unassigned · 3 in A" - a quick read of where the picked students are now.
  const selectedFromSummary = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of selectedStudents) counts.set(s.section || "Unassigned", (counts.get(s.section || "Unassigned") ?? 0) + 1);
    return Array.from(counts.entries()).map(([label, n]) => (label === "Unassigned" ? `${n} unassigned` : `${n} in ${label}`)).join(" · ");
  }, [selectedStudents]);
  // Sections that can take EVERY selected student: one year, and each section
  // must feed each student's own branch. The server re-checks all of this per
  // student; narrowing here just keeps impossible choices off the list.
  const bulkTargetSections = useMemo(() => {
    return sectionsAcceptingAll(managedSections, selectedStudents).sort((a, b) => a.name.localeCompare(b.name));
  }, [managedSections, selectedStudents]);
  const bulkSectionLabels = useMemo(
    () => disambiguateSectionLabels(bulkTargetSections, departments),
    [bulkTargetSections, departments]
  );

  function toggleSelected(row: StudentRow, checked: boolean) {
    setSelectedRows((prev) => {
      const next = new Map(prev);
      if (checked) next.set(row.id, row); else next.delete(row.id);
      return next;
    });
  }
  function setAllSelected(rows: StudentRow[], checked: boolean) {
    setSelectedRows((prev) => {
      const next = new Map(prev);
      for (const r of rows) { if (checked) next.set(r.id, r); else next.delete(r.id); }
      return next;
    });
  }
  // A student whose row was just changed (assigned, unassigned, edited) leaves
  // the selection - the row it was ticked from is out of date now.
  function dropFromSelection(id: string) {
    setSelectedRows((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
  }

  // Everything below asks the server for the matching students instead of
  // looking through a downloaded list: the roster is paged, so the rows a bulk
  // selection means are mostly not on screen. Always scoped by the current
  // Department/Course/Year filters (never the search box), as before.
  async function fetchMatching(extra: Record<string, string>): Promise<{ students: StudentRow[]; truncated: boolean }> {
    const params = filterQuery();
    params.set("selectAll", "1");
    for (const [k, v] of Object.entries(extra)) params.set(k, v);
    const res = await fetch(`/api/college/students?${params.toString()}`);
    const json = await res.json() as { students?: StudentRow[]; truncated?: boolean; error?: string };
    if (!res.ok) throw new Error(json.error ?? "Unable to load students");
    return { students: json.students ?? [], truncated: !!json.truncated };
  }

  // Adds every unassigned student matching the current filters to the selection.
  async function selectAllUnassigned() {
    setIsSelecting(true);
    try {
      const { students: matches, truncated } = await fetchMatching({ unassigned: "1" });
      setAllSelected(matches, true);
      toast({
        variant: truncated ? "destructive" : "success",
        title: truncated
          ? `Only the first ${matches.length} unassigned students were selected`
          : `${matches.length} unassigned student${matches.length === 1 ? "" : "s"} selected`,
      });
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to select students" });
    } finally {
      setIsSelecting(false);
    }
  }

  // Adds every student matching the current filters whose rollNumber falls
  // between rollFrom/rollTo (inclusive, whichever order they were typed in) to
  // the selection, so an HOD can tick e.g. 23471A0401-23471A0460 in one go
  // instead of checking 60 rows by hand, then run the existing Move/Assign
  // bulk action on the result.
  async function selectRollRange() {
    const from = rollFrom.trim().toUpperCase();
    const to = rollTo.trim().toUpperCase();
    if (!from || !to) return;
    const [lo, hi] = from <= to ? [from, to] : [to, from];
    setIsSelecting(true);
    try {
      const { students: matches, truncated } = await fetchMatching({ rollFrom: lo, rollTo: hi });
      if (matches.length === 0) {
        toast({ variant: "destructive", title: `No students found with Regd. Nos between ${lo} and ${hi}` });
        return;
      }
      setAllSelected(matches, true);
      toast({
        variant: truncated ? "destructive" : "success",
        title: truncated
          ? `Only the first ${matches.length} students with Regd. No ${lo} - ${hi} were selected`
          : `${matches.length} student${matches.length === 1 ? "" : "s"} selected (Regd. No ${lo} - ${hi})`,
      });
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to select students" });
    } finally {
      setIsSelecting(false);
    }
  }

  async function requestBulk(body: Record<string, unknown>): Promise<BulkPlan & { moved: number }> {
    const res = await fetch("/api/college/students/bulk-move", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ studentIds: selectedStudents.map((s) => s.id), ...body }),
    });
    const json = await res.json() as { error?: string; moves?: BulkPlan["moves"]; skipped?: BulkPlan["skipped"]; moved?: number };
    if (!res.ok) throw new Error(json.error ?? "Request failed");
    return { moves: json.moves ?? [], skipped: json.skipped ?? [], moved: json.moved ?? 0 };
  }

  // Every change is previewed first (a dry run - nothing is written) so the
  // HOD sees exactly who moves and who is skipped, and why, before confirming.
  async function previewBulk(mode: BulkMode, sectionId: string) {
    if (mode === "move" && !sectionId) { setBulkPlan(null); return; }
    setIsPreviewing(true);
    setBulkPlan(null);
    try {
      const plan = await requestBulk(mode === "unassign" ? { unassign: true, dryRun: true } : { targetSectionId: sectionId, dryRun: true });
      setBulkPlan(plan);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to preview" });
    } finally {
      setIsPreviewing(false);
    }
  }

  function openBulk(mode: BulkMode) {
    setBulkMode(mode);
    setBulkSectionId("");
    setBulkPlan(null);
    if (mode === "unassign") void previewBulk("unassign", "");
  }

  function closeBulk() {
    setBulkMode(null);
    setBulkSectionId("");
    setBulkPlan(null);
  }

  async function applyBulk() {
    if (!bulkMode || !bulkPlan || bulkPlan.moves.length === 0) return;
    setIsBulkApplying(true);
    try {
      const result = await requestBulk(bulkMode === "unassign" ? { unassign: true } : { targetSectionId: bulkSectionId });
      const sectionName = bulkTargetSections.find((s) => s.id === bulkSectionId)?.name;
      toast({
        variant: "success",
        title: bulkMode === "unassign"
          ? `Unassigned ${result.moved} student${result.moved === 1 ? "" : "s"}`
          : `Moved ${result.moved} student${result.moved === 1 ? "" : "s"} to Section ${sectionName ?? ""}`.trim(),
        description: result.skipped.length > 0 ? `${result.skipped.length} skipped - left as they were.` : undefined,
      });
      setSelectedRows(new Map());
      closeBulk();
      void reload();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to move students" });
    } finally {
      setIsBulkApplying(false);
    }
  }

  return {
    selectedIds, selectedStudents, selectedYears, selectedPlacedCount, selectedFromSummary, bulkTargetSections, bulkSectionLabels,
    toggleSelected, setAllSelected, dropFromSelection, clearSelection: () => setSelectedRows(new Map()),
    isSelecting, selectAllUnassigned, selectRollRange,
    bulkMode, bulkSectionId, setBulkSectionId, bulkPlan, isPreviewing, isBulkApplying, openBulk, closeBulk, previewBulk, applyBulk,
  };
}
