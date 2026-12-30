import { useMemo, useState } from "react";
import { toast } from "@/hooks/useToast";
import { disambiguateSectionLabels } from "@/lib/sections/sectionLabel";
import type { Department } from "@/types";
import { cohortTargetSections, sameProgramme, type CatalogIds } from "./placement";
import type { SectionRow, StudentRow } from "./types";

/** "Distribute Unassigned": the cohort, the picks and the request. */
export function useDistribution({ managedSections, departments, catalogIdByCourseId, clearSelection, reload }: {
  managedSections: SectionRow[]; departments: Department[]; catalogIdByCourseId: CatalogIds;
  clearSelection: () => void; reload: () => Promise<void>;
}) {
  // Unassigned students only (section == "") - the Distribute dialog's cohort,
  // fetched when it opens.
  const [unassignedStudents, setUnassignedStudents] = useState<StudentRow[]>([]);
  const [isCohortLoading, setIsCohortLoading] = useState(false);

  const [distributeOpen, setDistributeOpen] = useState(false);
  const [distDept, setDistDept] = useState("");
  // The real branch to route through, when distDept is a shared-first-year
  // grouping department (e.g. "BS-Mathematics") whose sections are filed under
  // the branches it manages (e.g. "cse"), never under itself.
  const [distBranch, setDistBranch] = useState("");
  const [distYear, setDistYear] = useState("");
  // Only asked for when the filtered unassigned cohort itself spans more than
  // one course (distCohortCourseIds below) - a department running two courses
  // (e.g. B.Tech and M.Tech) can have unassigned students pending for both at
  // once, and target sections must be scoped to exactly one (see
  // StudentRecord.courseId's doc-comment).
  const [distCourseId, setDistCourseId] = useState("");
  const [distSectionIds, setDistSectionIds] = useState<string[]>([]);
  const [isDistributing, setIsDistributing] = useState(false);

  // The Distribute dialog's cohort: only students not yet in a section, read
  // when the dialog opens.
  async function loadCohort() {
    setIsCohortLoading(true);
    try {
      const res = await fetch("/api/college/students?selectAll=1&unassigned=1");
      const json = await res.json() as { students?: StudentRow[]; error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to load unassigned students");
      setUnassignedStudents(json.students ?? []);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to load unassigned students" });
    } finally {
      setIsCohortLoading(false);
    }
  }

  // `unassignedStudents` (state above) is the cohort of unassigned students this
  // HOD can actually section - excludes view-only ("secondary") cross-listed
  // students, e.g. someone else's branch merely pre-registered here. Drives the
  // Department/Year pickers below so a branch with unassigned students but no
  // sections *yet* still shows up (steering the HOD to create sections first)
  // instead of the pickers looking empty.
  const distDepartments = useMemo(
    () => Array.from(new Set(unassignedStudents.map((s) => s.department).filter(Boolean))).sort(),
    [unassignedStudents]
  );
  // The real branches distDept's unassigned students are pre-registered to
  // (e.g. "cse", "IT" under "BS-Mathematics") - present only for a
  // shared-first-year grouping department, since a plain department's
  // students carry no secondaryDepartment at all. Forces the branch pick
  // below before sections (filed under the branch, never the grouping
  // department) can be found.
  const distBranches = useMemo(
    () => Array.from(new Set(
      unassignedStudents.filter((s) => s.department === distDept).map((s) => s.secondaryDepartment).filter(Boolean)
    )).sort() as string[],
    [unassignedStudents, distDept]
  );
  // Which department sections/placement actually resolve against - the chosen
  // branch once one is required and picked, otherwise distDept itself.
  const distTargetDept = distBranches.length > 0 ? distBranch : distDept;
  // The unassigned cohort narrowed to (department, branch) - reused below for
  // both the Year options and, once a year is also picked, the course check.
  const distCohortByDeptBranch = useMemo(
    () => unassignedStudents.filter((s) =>
      s.department === distDept && (distBranches.length === 0 || s.secondaryDepartment === distBranch)
    ),
    [unassignedStudents, distDept, distBranch, distBranches.length]
  );
  const distYears = useMemo(
    () => Array.from(new Set(distCohortByDeptBranch.map((s) => s.year))).sort((a, b) => a - b),
    [distCohortByDeptBranch]
  );
  const distCohortByYear = useMemo(
    () => distCohortByDeptBranch.filter((s) => String(s.year) === distYear),
    [distCohortByDeptBranch, distYear]
  );
  // Distinct courses this (department, branch, year) cohort has actually
  // declared (StudentRecord.courseId - blank/undeclared students are excluded,
  // since they impose no constraint). A department running two courses (e.g.
  // B.Tech and M.Tech) can have unassigned students pending for both at once -
  // target sections must be scoped to exactly one course (a department can run
  // a same-named section under more than one - see StudentRecord.courseId's
  // doc-comment), so a genuinely mixed cohort needs an explicit pick below
  // rather than silently offering every course's sections together.
  const distCohortCourseIds = useMemo(
    () => Array.from(new Set(distCohortByYear.map((s) => s.courseId).filter((c): c is string => !!c))),
    [distCohortByYear]
  );
  // Whether this cohort is genuinely mixed-PROGRAMME, not just spread across
  // more than one Course document of the exact same programme (see
  // catalogIdByCourseId's own doc-comment above) - the thing that actually
  // needs an explicit pick below.
  const distCohortCatalogIds = useMemo(
    () => Array.from(new Set(distCohortCourseIds.map((id) => catalogIdByCourseId.get(id)).filter((c): c is string => !!c))),
    [distCohortCourseIds, catalogIdByCourseId]
  );
  // One representative courseId per genuinely distinct programme, for the
  // Course picker below - without this, two courseIds of the exact same
  // programme (see catalogIdByCourseId's own doc-comment) would show as two
  // identically-labeled "Bachelor of Technology" options.
  const distCohortProgrammeOptions = useMemo(() => {
    const seen = new Set<string>();
    const options: string[] = [];
    for (const cid of distCohortCourseIds) {
      const key = catalogIdByCourseId.get(cid) ?? cid;
      if (seen.has(key)) continue;
      seen.add(key);
      options.push(cid);
    }
    return options;
  }, [distCohortCourseIds, catalogIdByCourseId]);
  // Automatic when the cohort is uniform (0 or 1 distinct PROGRAMME declared -
  // any one of its actual courseIds works, since sameProgramme treats them as
  // interchangeable below), otherwise whatever was explicitly picked via the
  // Course selector.
  const effectiveDistCourseId = distCohortCatalogIds.length <= 1 ? distCohortCourseIds[0] : distCourseId;
  const distTargetSections = useMemo(
    () => cohortTargetSections(
      managedSections,
      { dept: distDept, branch: distBranches.length > 0 ? distBranch : "", year: distYear, courseId: effectiveDistCourseId },
      catalogIdByCourseId,
    ),
    [managedSections, distDept, distBranch, distBranches.length, distYear, effectiveDistCourseId, catalogIdByCourseId]
  );
  // A department can run the same section name under more than one course
  // (e.g. "IT-A" under both B.Tech and M.Tech) - this list isn't scoped to a
  // single course, so identical-looking checkboxes need the course name added
  // to tell them apart. Sections that are already unique are left as-is.
  const distSectionLabels = useMemo(
    () => disambiguateSectionLabels(distTargetSections, departments),
    [distTargetSections, departments]
  );
  const unassignedCount = useMemo(() => {
    // A mixed-PROGRAMME cohort with no course picked yet isn't actionable -
    // showing "everyone" here would overcount (some belong to a different
    // course). Not triggered merely by more than one Course DOCUMENT being
    // present, same distinction as distTargetSections above.
    if (distCohortCatalogIds.length > 1 && !distCourseId) return 0;
    return distCohortByYear.filter((s) => !effectiveDistCourseId || !s.courseId || sameProgramme(catalogIdByCourseId, s.courseId, effectiveDistCourseId)).length;
  }, [distCohortByYear, distCohortCatalogIds.length, distCourseId, effectiveDistCourseId, catalogIdByCourseId]);

  function toggleDistSection(id: string, checked: boolean) {
    setDistSectionIds((prev) => (checked ? [...prev, id] : prev.filter((x) => x !== id)));
  }

  async function handleDistribute() {
    if (!distDept || (distBranches.length > 0 && !distBranch) || !distYear || distSectionIds.length === 0) {
      toast({ variant: "destructive", title: "Pick a department, year, and at least one section" });
      return;
    }
    setIsDistributing(true);
    try {
      const res = await fetch("/api/college/students/distribute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          department: distDept,
          ...(distBranch ? { secondaryDepartment: distBranch } : {}),
          year: Number(distYear),
          sectionIds: distSectionIds,
        }),
      });
      const json = await res.json() as {
        error?: string;
        moved?: number;
        sections?: { sectionName: string; studentCount: number }[];
        invalidStudents?: { id: string; name?: string }[];
      };
      if (!res.ok) {
        if (res.status === 409) throw new Error(json.error ?? "Another distribution is already running for this department - try again shortly");
        if (json.invalidStudents?.length) {
          throw new Error(
            `${json.invalidStudents.length} student(s) have a missing/blank name - fix them before distributing: ${
              json.invalidStudents.map((s) => s.name || s.id).join(", ")
            }`
          );
        }
        throw new Error(json.error ?? "Unable to distribute");
      }
      const summary = (json.sections ?? []).map((s) => `${s.sectionName}: ${s.studentCount}`).join(", ");
      toast({ variant: "success", title: `Distributed ${json.moved} students`, description: summary });
      setDistributeOpen(false);
      setDistCourseId("");
      setDistSectionIds([]);
      clearSelection();
      void reload();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to distribute" });
    } finally {
      setIsDistributing(false);
    }
  }

  return {
    distributeOpen, setDistributeOpen, loadCohort, isCohortLoading, distDept, setDistDept, distBranch, setDistBranch, distYear, setDistYear,
    distCourseId, setDistCourseId, distSectionIds, setDistSectionIds, isDistributing, distDepartments, distBranches, distYears,
    distTargetDept, distCohortCatalogIds, distCohortProgrammeOptions, effectiveDistCourseId, distTargetSections, distSectionLabels,
    unassignedCount, toggleDistSection, handleDistribute,
  };
}
