import { toast } from "@/hooks/useToast";
import { findBlankEntry, type BlankEntryHit } from "@/lib/faculty/blankEntries";
import type { FacultyProfileFields } from "@/types";

// Brings the empty row into view and flashes a red ring round it, so the person sees which one the message is about.
function showBlankRow(hit: BlankEntryHit): void {
  if (typeof document === "undefined") return;
  const group = Array.from(document.querySelectorAll<HTMLElement>("[data-repeat-group]")).find((g) => g.dataset.repeatGroup === hit.group);
  const row = group?.querySelector<HTMLElement>(`:scope > [data-repeat-row="${hit.index}"]`);
  if (!row) return;
  row.scrollIntoView({ behavior: "smooth", block: "center" });
  const ring = ["ring-2", "ring-destructive", "ring-offset-2"];
  row.classList.add(...ring);
  window.setTimeout(() => row.classList.remove(...ring), 3000);
}

/**
 * Call at the start of a Professional Development save. Returns true (after telling the person which row and scrolling
 * to it) when a row is completely empty - the caller then stops. Any other module, or a clean list, returns false.
 */
export function blockOnBlankEntry(moduleKey: string, academicProfile: Partial<FacultyProfileFields> | undefined): boolean {
  const hit = findBlankEntry(moduleKey, academicProfile);
  if (!hit) return false;
  toast({ variant: "destructive", title: "An empty entry can't be saved", description: hit.message });
  showBlankRow(hit);
  return true;
}
