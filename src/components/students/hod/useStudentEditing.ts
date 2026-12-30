import { useMemo, useRef, useState } from "react";
import { toast } from "@/hooks/useToast";
import { disambiguateSectionLabels } from "@/lib/sections/sectionLabel";
import type { Department } from "@/types";
import { studentTargetSections, type CatalogIds } from "./placement";
import type { SectionRow, StudentRow } from "./types";

/** One student at a time: Set Regd. No / lab batch, and Assign / Move / Unassign. */
export function useStudentEditing({ managedSections, departments, catalogIdByCourseId, dropFromSelection, reload }: {
  managedSections: SectionRow[]; departments: Department[]; catalogIdByCourseId: CatalogIds;
  dropFromSelection: (id: string) => void; reload: () => Promise<void>;
}) {
  const [editTarget, setEditTarget] = useState<StudentRow | null>(null);
  const [editRoll, setEditRoll] = useState("");
  const [editLabBatch, setEditLabBatch] = useState("");
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Per-student section assignment - the same move the bulk Distribute dialog
  // does for a whole cohort, but for one student at a time (e.g. placing the
  // handful left over after an uneven bulk split, or moving someone who was
  // sectioned wrong). Reuses students/[id] PATCH's targetSectionId move, which
  // already corrects `department` to the section's own and resolves/clears
  // secondaryDepartment - the single-student counterpart of the bulk fix above.
  const [assignTarget, setAssignTarget] = useState<StudentRow | null>(null);
  const [assignSectionId, setAssignSectionId] = useState("");
  const [isAssigning, setIsAssigning] = useState(false);
  const [isUnassigning, setIsUnassigning] = useState(false);

  const assignTargetSections = useMemo(
    () => (assignTarget ? studentTargetSections(assignTarget, managedSections, catalogIdByCourseId) : []),
    [assignTarget, managedSections, catalogIdByCourseId]
  );
  const assignSectionLabels = useMemo(
    () => disambiguateSectionLabels(assignTargetSections, departments),
    [assignTargetSections, departments]
  );

  // Existing lab-batch labels already in use in this student's own section -
  // offered as datalist suggestions so a second student gets typed in as
  // exactly "Batch 1" again rather than a near-miss ("batch1", "Batch  1")
  // that would silently exclude them from that batch's attendance roster
  // (labBatch match is case/whitespace-insensitive, but only once it's an
  // exact word-for-word match otherwise - see sectionRoster.ts).
  // They're read from the student's own section when the Edit dialog opens (a
  // section is a few dozen students), and kept per section until one of its
  // students is saved - the full roster is no longer loaded to derive them.
  const labBatchCache = useRef(new Map<string, string[]>());
  const [editLabBatchSuggestions, setEditLabBatchSuggestions] = useState<string[]>([]);
  async function loadLabBatchSuggestions(student: StudentRow) {
    if (!student.section) { setEditLabBatchSuggestions([]); return; }
    const key = `${student.department}|${student.section}|${student.year}`;
    const cached = labBatchCache.current.get(key);
    if (cached) { setEditLabBatchSuggestions(cached); return; }
    setEditLabBatchSuggestions([]);
    try {
      const res = await fetch(`/api/college/students?section=${encodeURIComponent(student.section)}&year=${student.year}`);
      const json = await res.json() as { students?: StudentRow[] };
      const labels = (json.students ?? [])
        .filter((s) => s.department === student.department && s.section === student.section && s.year === student.year)
        .map((s) => (s.labBatch as string | undefined)?.trim())
        .filter((v): v is string => !!v);
      const suggestions = Array.from(new Set(labels)).sort();
      labBatchCache.current.set(key, suggestions);
      setEditLabBatchSuggestions(suggestions);
    } catch { /* suggestions are only a convenience */ }
  }

  function openEdit(student: StudentRow) {
    void loadLabBatchSuggestions(student);
    setEditTarget(student);
    setEditRoll(student.rollNumber ?? "");
    setEditLabBatch((student.labBatch as string | undefined) ?? "");
  }

  function openAssign(student: StudentRow) {
    setAssignTarget(student);
    setAssignSectionId("");
  }

  async function handleAssign() {
    if (!assignTarget || !assignSectionId) return;
    setIsAssigning(true);
    try {
      const res = await fetch(`/api/college/students/${assignTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetSectionId: assignSectionId }),
      });
      const json = await res.json() as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to assign section");
      toast({ variant: "success", title: `${assignTarget.name} assigned` });
      dropFromSelection(assignTarget.id);
      setAssignTarget(null);
      void reload();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to assign section" });
    } finally {
      setIsAssigning(false);
    }
  }

  // Removes a student from their current section back to "Unassigned" -
  // keeps the student record (Regd. No, department, course intact),
  // unlike the row's separate delete action which removes them outright.
  async function handleUnassign() {
    if (!assignTarget) return;
    setIsUnassigning(true);
    try {
      const res = await fetch(`/api/college/students/${assignTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ unassign: true }),
      });
      const json = await res.json() as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to unassign");
      toast({ variant: "success", title: `${assignTarget.name} unassigned` });
      dropFromSelection(assignTarget.id);
      setAssignTarget(null);
      void reload();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to unassign" });
    } finally {
      setIsUnassigning(false);
    }
  }

  async function handleSaveEdit() {
    if (!editTarget) return;
    setIsSavingEdit(true);
    try {
      const res = await fetch(`/api/college/students/${editTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rollNumber: editRoll.trim(), labBatch: editLabBatch.trim() }),
      });
      const json = await res.json() as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to update student");
      toast({ variant: "success", title: "Student updated" });
      labBatchCache.current.delete(`${editTarget.department}|${editTarget.section}|${editTarget.year}`);
      dropFromSelection(editTarget.id);
      setEditTarget(null);
      void reload();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to update student" });
    } finally {
      setIsSavingEdit(false);
    }
  }

  return {
    editTarget, setEditTarget, editRoll, setEditRoll, editLabBatch, setEditLabBatch, editLabBatchSuggestions, isSavingEdit,
    openEdit, handleSaveEdit,
    assignTarget, setAssignTarget, assignSectionId, setAssignSectionId, assignTargetSections, assignSectionLabels,
    isAssigning, isUnassigning, openAssign, handleAssign, handleUnassign,
  };
}
