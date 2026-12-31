import type { Firestore } from "firebase-admin/firestore";
import { listHostelAcademicYears } from "@/lib/hostel/academicYears";
import { listCollegeHostelIncidents } from "@/lib/hostel/incidents";
import { hiddenKeysFor } from "@/lib/students/visibilityServer";
import {
  getCollegeHostelOverview,
  hostelCol,
  listBlocks,
  listReps,
  summarize,
  type CollegeHostelOverview,
} from "@/lib/hostel/server";
import type {
  HostelAcademicYearEntry,
  HostelIncidentReport,
  HostelIssueReport,
} from "@/types/hostel";

export interface CollegeBlockMeta {
  area: string;
  floors: number;
  rooms: number;
  acBeds: number;
  mineAc: number;
  mineNonAc: number;
  wardens: { uid: string; name: string; mobile: string; email: string }[];
  reps: { id: string; name: string; regdNo: string }[];
  openIncidents: number;
}

export interface CollegeHostelSplitStats {
  totalHostellers: number;
  allottedCount: number;
  unallottedCount: number;
  acCount: number;
  nonAcCount: number;
  boysCount: number;
  girlsCount: number;
}

export interface CollegeHostelViewResponse extends CollegeHostelOverview {
  collegeName: string;
  blockMeta: Record<string, CollegeBlockMeta>;
  departments: string[];
  departmentCounts: { department: string; allotted: number; unallotted: number }[];
  floors: number[];
  floorsByBlock: Record<string, number[]>;
  splitStats: CollegeHostelSplitStats;
  incidentsSummary: { total: number; open: number; resolved: number };
  recentOpenIncidents: HostelIncidentReport[];
  issuesSummary?: { total: number; pending: number; completed: number };
  academicDates: HostelAcademicYearEntry[];
  totalMatchingStudents?: number;
  totalMatchingUnallotted?: number;
}

/** Shared summary + lazy-filtered query builder for College Hostel AO, Principal, and Vice Principal dashboards. */
export async function buildCollegeHostelView(
  db: Firestore,
  locationId: string,
  collegeId: string,
  sp: URLSearchParams,
  options?: { includeIssues?: boolean; allottedTabName?: string; /** Whose Student Data Visibility applies. */ viewerRole?: string },
): Promise<CollegeHostelViewResponse> {
  const summaryOnly = sp.get("summaryOnly") === "true";
  const includeIssues = options?.includeIssues ?? false;
  const allottedTabName = options?.allottedTabName ?? "students";

  const [
    overview,
    collegeSnap,
    allBlocks,
    blockSummaries,
    wardensSnap,
    repsList,
    incidents,
    issuesSnap,
    academicYears,
  ] = await Promise.all([
    getCollegeHostelOverview(db, locationId, collegeId),
    db.collection("colleges").doc(collegeId).get(),
    listBlocks(db, locationId),
    summarize(db, locationId),
    hostelCol(db, locationId, "locationUsers").where("role", "==", "WARDEN").get(),
    listReps(db, locationId),
    listCollegeHostelIncidents(db, locationId, collegeId),
    includeIssues
      ? hostelCol(db, locationId, "hostelIssues").where("collegeId", "==", collegeId).get()
      : Promise.resolve(null),
    listHostelAcademicYears(db, locationId),
  ]);

  // Before the search below, so a hidden mobile number can't be searched for either.
  if (options?.viewerRole && (await hiddenKeysFor(db, collegeId, options.viewerRole))?.has("mobileNo")) {
    overview.students = overview.students.map((s) => ({ ...s, mobileNo: "" }));
  }

  const collegeName = collegeSnap.exists
    ? ((collegeSnap.data() as { name?: string }).name ?? collegeId)
    : collegeId;

  const wardenInfo = new Map<string, { uid: string; name: string; mobile: string; email: string }>();
  for (const d of wardensSnap.docs) {
    const data = d.data() as { name?: string; mobile?: string; email?: string; isActive?: boolean };
    if (data.isActive !== false) {
      wardenInfo.set(d.id, {
        uid: d.id,
        name: data.name ?? d.id,
        mobile: data.mobile ?? "",
        email: data.email ?? "",
      });
    }
  }

  const summaryById = new Map(blockSummaries.map((s) => [s.id, s]));
  const openIncidentsByBlock = new Map<string, number>();
  for (const inc of incidents) {
    if (inc.status !== "OPEN") continue;
    const targets = Array.isArray(inc.blockIds) && inc.blockIds.length > 0 ? inc.blockIds : [inc.blockId];
    for (const bid of targets) {
      if (bid) openIncidentsByBlock.set(bid, (openIncidentsByBlock.get(bid) ?? 0) + 1);
    }
  }

  const mineAcByBlock = new Map<string, number>();
  const mineNonAcByBlock = new Map<string, number>();
  const floorsSet = new Set<number>();
  const floorsByBlock: Record<string, number[]> = {};
  const deptSet = new Set<string>();
  const deptCountsMap = new Map<string, { department: string; allotted: number; unallotted: number }>();
  let acCount = 0;
  let boysCount = 0;
  let girlsCount = 0;

  for (const s of overview.students) {
    if (s.ac) {
      acCount += 1;
      mineAcByBlock.set(s.blockId, (mineAcByBlock.get(s.blockId) ?? 0) + 1);
    } else {
      mineNonAcByBlock.set(s.blockId, (mineNonAcByBlock.get(s.blockId) ?? 0) + 1);
    }
    const g = s.gender.trim().toLowerCase();
    if (g === "male") boysCount += 1;
    else if (g === "female") girlsCount += 1;

    if (s.floor != null) {
      floorsSet.add(s.floor);
      if (!floorsByBlock[s.blockId]) floorsByBlock[s.blockId] = [];
      if (!floorsByBlock[s.blockId].includes(s.floor)) floorsByBlock[s.blockId].push(s.floor);
    }
    const dept = s.department || "Unassigned";
    if (s.department) deptSet.add(s.department);
    const cur = deptCountsMap.get(dept) ?? { department: dept, allotted: 0, unallotted: 0 };
    cur.allotted += 1;
    deptCountsMap.set(dept, cur);
  }

  for (const u of overview.unallotted) {
    const dept = u.department || "Unassigned";
    if (u.department) deptSet.add(u.department);
    const cur = deptCountsMap.get(dept) ?? { department: dept, allotted: 0, unallotted: 0 };
    cur.unallotted += 1;
    deptCountsMap.set(dept, cur);
  }

  for (const key of Object.keys(floorsByBlock)) {
    floorsByBlock[key].sort((a, b) => a - b);
  }

  const activeBlocks = overview.blocks.filter(
    (b) => b.mine > 0 || (Array.isArray(b.collegeIds) && b.collegeIds.includes(collegeId)),
  );
  const activeBlockIds = new Set(activeBlocks.map((b) => b.id));

  const blockMeta: Record<string, CollegeBlockMeta> = {};
  for (const b of allBlocks) {
    if (!activeBlockIds.has(b.id)) continue;
    const s = summaryById.get(b.id);
    blockMeta[b.id] = {
      area: b.area ?? "",
      floors: b.floors,
      rooms: s?.rooms ?? 0,
      acBeds: s?.acBeds ?? 0,
      mineAc: mineAcByBlock.get(b.id) ?? 0,
      mineNonAc: mineNonAcByBlock.get(b.id) ?? 0,
      wardens: b.wardenUids
        .map((uid) => wardenInfo.get(uid))
        .filter((w): w is { uid: string; name: string; mobile: string; email: string } => Boolean(w)),
      reps: repsList
        .filter((r) => r.blockId === b.id)
        .map((r) => ({ id: r.id, name: r.name, regdNo: r.regdNo })),
      openIncidents: openIncidentsByBlock.get(b.id) ?? 0,
    };
  }

  let issuesSummary: { total: number; pending: number; completed: number } | undefined;
  if (issuesSnap) {
    const issues = issuesSnap.docs.map((d) => d.data() as HostelIssueReport);
    issuesSummary = {
      total: issues.length,
      pending: issues.filter((i) => i.status === "PENDING").length,
      completed: issues.filter((i) => i.status === "COMPLETED").length,
    };
  }

  const openIncidents = incidents.filter((i) => i.status === "OPEN");
  const incidentsSummary = {
    total: incidents.length,
    open: openIncidents.length,
    resolved: incidents.length - openIncidents.length,
  };

  const academicDates = academicYears.filter((e) => e.collegeId === collegeId);
  const splitStats: CollegeHostelSplitStats = {
    totalHostellers: overview.students.length + overview.unallotted.length,
    allottedCount: overview.students.length,
    unallottedCount: overview.unallotted.length,
    acCount,
    nonAcCount: overview.students.length - acCount,
    boysCount,
    girlsCount,
  };
  const departmentCounts = [...deptCountsMap.values()].sort(
    (a, b) => (b.allotted + b.unallotted) - (a.allotted + a.unallotted),
  );
  const departments = [...deptSet].sort();
  const floors = [...floorsSet].sort((a, b) => a - b);

  if (summaryOnly) {
    return {
      ...overview,
      blocks: activeBlocks,
      students: [],
      unallotted: [],
      collegeName,
      blockMeta,
      departments,
      departmentCounts,
      floors,
      floorsByBlock,
      splitStats,
      incidentsSummary,
      recentOpenIncidents: openIncidents.slice(0, 3),
      ...(issuesSummary ? { issuesSummary } : {}),
      academicDates,
    };
  }

  const tabParam = sp.get("tab") ?? "";
  const blockFilter = sp.get("blockId") ?? "";
  const floorFilter = sp.get("floor") ?? "";
  const acFilter = sp.get("ac") ?? "";
  const deptFilter = sp.get("department") ?? "";
  const yearFilter = sp.get("year") ?? "";
  const genderFilter = sp.get("gender") ?? "";
  const qText = (sp.get("q") ?? "").trim().toLowerCase();
  const rawLimit = Number(sp.get("limit"));
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 500) : 0;

  let filteredStudents = overview.students;
  if (blockFilter && blockFilter !== "ALL") {
    filteredStudents = filteredStudents.filter((s) => s.blockId === blockFilter);
  }
  if (floorFilter && floorFilter !== "ALL") {
    filteredStudents = filteredStudents.filter((s) => String(s.floor) === floorFilter);
  }
  if (acFilter === "AC") filteredStudents = filteredStudents.filter((s) => s.ac);
  else if (acFilter === "NON_AC") filteredStudents = filteredStudents.filter((s) => !s.ac);
  if (deptFilter && deptFilter !== "ALL") {
    filteredStudents = filteredStudents.filter((s) => s.department === deptFilter);
  }
  if (yearFilter && yearFilter !== "ALL") {
    filteredStudents = filteredStudents.filter((s) => String(s.year) === yearFilter);
  }
  if (genderFilter && genderFilter !== "ALL") {
    filteredStudents = filteredStudents.filter((s) => s.gender.trim().toLowerCase() === genderFilter.toLowerCase());
  }
  if (qText) {
    filteredStudents = filteredStudents.filter((s) =>
      `${s.name} ${s.regdNo} ${s.room} ${s.block} ${s.department} ${s.course} ${s.mobileNo ?? ""}`.toLowerCase().includes(qText),
    );
  }

  let filteredUnallotted = overview.unallotted;
  if (deptFilter && deptFilter !== "ALL") {
    filteredUnallotted = filteredUnallotted.filter((s) => s.department === deptFilter);
  }
  if (yearFilter && yearFilter !== "ALL") {
    filteredUnallotted = filteredUnallotted.filter((s) => String(s.year) === yearFilter);
  }
  if (genderFilter && genderFilter !== "ALL") {
    filteredUnallotted = filteredUnallotted.filter((s) => s.gender.trim().toLowerCase() === genderFilter.toLowerCase());
  }
  if (qText) {
    filteredUnallotted = filteredUnallotted.filter((s) =>
      `${s.name} ${s.regdNo} ${s.department} ${s.course}`.toLowerCase().includes(qText),
    );
  }

  const totalMatchingStudents = filteredStudents.length;
  const totalMatchingUnallotted = filteredUnallotted.length;
  if (tabParam === allottedTabName) {
    filteredUnallotted = [];
    if (limit > 0) filteredStudents = filteredStudents.slice(0, limit);
  } else if (tabParam === "unallotted") {
    filteredStudents = [];
    if (limit > 0) filteredUnallotted = filteredUnallotted.slice(0, limit);
  } else if (limit > 0) {
    filteredStudents = filteredStudents.slice(0, limit);
    filteredUnallotted = filteredUnallotted.slice(0, limit);
  }

  return {
    ...overview,
    blocks: activeBlocks,
    students: filteredStudents,
    unallotted: filteredUnallotted,
    totalMatchingStudents,
    totalMatchingUnallotted,
    collegeName,
    blockMeta,
    departments,
    departmentCounts,
    floors,
    floorsByBlock,
    splitStats,
    incidentsSummary,
    recentOpenIncidents: openIncidents.slice(0, 3),
    ...(issuesSummary ? { issuesSummary } : {}),
    academicDates,
  };
}
