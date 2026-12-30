import { useMemo, useState } from "react";
import { toast } from "@/hooks/useToast";
import type { StudentListItem } from "@/types";
import { filtersToParams, type StudentListFilters } from "./listFilters";

/** Ticked students of the list: kept across pages and filter changes. */
export function useStudentSelection(students: StudentListItem[], appliedFilters: StudentListFilters | null) {
  // Bulk removal: selection is keyed by student id and persists across page/
  // filter changes, so "filter by department, select all, delete" (department-
  // wide removal) and "clear filters, select all, delete" (remove everyone)
  // both fall out of the same mechanism as picking individual rows - no
  // separate "delete all" / "delete by department" actions needed. The header
  // checkbox only reaches the current page (standard for a paginated table);
  // "Select all N matching" below is the deliberate, explicit way to extend a
  // selection to every student the current filters match, not just this page.
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [isSelectingAll, setIsSelectingAll] = useState(false);

  // Trusting `selected` directly (no cross-check against the currently loaded
  // page) is safe here: only one page of students is ever held in memory at
  // once, so a selection made on another page can't be re-validated locally -
  // the bulk action reports an id that's no longer live as "skipped".
  const selectedIds = useMemo(() => Object.keys(selected).filter((id) => selected[id]), [selected]);
  const selectedCount = selectedIds.length;
  const allPageSelected = students.length > 0 && students.every((s) => selected[s.id]);
  const somePageSelected = students.some((s) => selected[s.id]);

  function toggleSelectAllOnPage(checked: boolean | "indeterminate") {
    const shouldSelect = checked === true;
    setSelected((prev) => {
      const next = { ...prev };
      for (const s of students) {
        if (shouldSelect) next[s.id] = true;
        else delete next[s.id];
      }
      return next;
    });
  }

  function toggleSelectOne(id: string, checked: boolean | "indeterminate") {
    setSelected((prev) => {
      const next = { ...prev };
      if (checked === true) next[id] = true;
      else delete next[id];
      return next;
    });
  }

  async function selectAllMatching() {
    // "Matching" means matching the list on screen - the applied snapshot, not
    // whatever has since been typed into the filter bar.
    if (!appliedFilters) return;
    setIsSelectingAll(true);
    try {
      const params = filtersToParams(appliedFilters);
      params.set("idsOnly", "1");
      const res = await fetch(`/api/college/students?${params.toString()}`);
      const json = await res.json() as { ids?: string[]; error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: json.error ?? "Unable to select all matching students" }); return; }
      setSelected((prev) => {
        const next = { ...prev };
        for (const id of json.ids ?? []) next[id] = true;
        return next;
      });
    } catch {
      toast({ variant: "destructive", title: "Network error - try again" });
    } finally {
      setIsSelectingAll(false);
    }
  }

  return {
    selected, selectedIds, selectedCount, allPageSelected, somePageSelected, isSelectingAll,
    toggleSelectAllOnPage, toggleSelectOne, selectAllMatching, clearSelection: () => setSelected({}),
  };
}
