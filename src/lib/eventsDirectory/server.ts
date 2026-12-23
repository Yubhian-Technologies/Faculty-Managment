import type { Firestore } from "firebase-admin/firestore";
import type { TrainingEntry } from "@/types";
import { EXPORT_FIELDS, type ExportGroupField } from "@/lib/faculty/csvColumns";
import { trainingCells } from "@/lib/faculty/exportFacultyCsv";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { normalizeAcademicProfile } from "@/lib/faculty/academicProfileCompat";
import { migrateFacultyDoc, migrateTrainingEntries } from "@/lib/faculty/fieldRenames";
import { listAll, listMine } from "@/lib/eventRequests/service";
import type { ActingUser, EventRequest } from "@/lib/eventRequests/types";
import { allDepartmentNames, ownDepartmentsOf } from "@/lib/studentPermissions/directory";
import { countEvents, roleLabelOf, typeLabelOf } from "./counts";
import { mergeEvents, eventTypeLabel, type FacultySource } from "./merge";
import type { DirectoryResponse, DirectoryRow, EventRow } from "./types";

// Loads what the viewer may see (HOD: their departments, Principal / Vice Principal / College Admin: the college,
// faculty: themselves), merges profile entries with approved requests, and shapes the answer.

const GROUP = EXPORT_FIELDS.find((f) => f.key === "fdpsWorkshopsMoocsCertificationsGroup") as ExportGroupField;
export const EVENT_COLUMNS: string[] = [...GROUP.subFieldLabels];

const PAGE = 100;
const MAX_PAGES = 30;

type Scope = DirectoryResponse["scope"];

function toSource(id: string, raw: Record<string, unknown>): FacultySource {
  const doc = migrateFacultyDoc(raw) as Record<string, unknown>;
  const profile = normalizeAcademicProfile(doc.academicProfile as Record<string, unknown> | undefined) as
    | { fdpsWorkshopsMoocsCertifications?: TrainingEntry[] } | undefined;
  return {
    facultyId: id,
    userUid: typeof doc.userUid === "string" ? doc.userUid : undefined,
    name: facultyDisplayName(doc as { legalName?: string; honorific?: string }) || String(doc.legalName ?? doc.name ?? ""),
    employeeId: String(doc.employeeId ?? ""),
    department: String(doc.department ?? ""),
    entries: migrateTrainingEntries(profile?.fdpsWorkshopsMoocsCertifications ?? []) as TrainingEntry[],
  };
}

async function loadFaculty(db: Firestore, collegeId: string, scope: Scope, user: ActingUser, departments: string[]): Promise<FacultySource[]> {
  const col = db.collection("colleges").doc(collegeId).collection("facultyMembers");
  const docs: FirebaseFirestore.QueryDocumentSnapshot[] = [];
  if (scope === "SELF") docs.push(...(await col.where("userUid", "==", user.uid).limit(1).get()).docs);
  else if (scope === "COLLEGE") docs.push(...(await col.get()).docs);
  else for (let i = 0; i < departments.length; i += 30) docs.push(...(await col.where("department", "in", departments.slice(i, i + 30)).get()).docs);
  return docs.map((d) => toSource(d.id, d.data() as Record<string, unknown>));
}

async function loadRequests(db: Firestore, user: ActingUser, scope: Scope): Promise<EventRequest[]> {
  const found: EventRequest[] = [];
  let before: string | undefined;
  for (let i = 0; i < MAX_PAGES; i++) {
    const opts = { limit: PAGE, ...(before ? { before } : {}) };
    const page = scope === "SELF" ? await listMine(db, user, opts) : await listAll(db, user, opts);
    found.push(...page);
    if (page.length < PAGE) break;
    before = page[page.length - 1].createdAt;
  }
  return found;
}

const OFFICE = ["PRINCIPAL", "VICE_PRINCIPAL"];

export function scopeOf(user: ActingUser): Scope {
  if (OFFICE.some((r) => user.roles.includes(r))) return "COLLEGE";
  if (user.roles.includes("HOD")) return "DEPARTMENT";
  return "SELF";
}

const yearOf = (e: TrainingEntry) => {
  const d = e.fromDate ?? "";
  return /^\d{4}/.test(d) ? Number(d.slice(0, 4)) : e.year ?? null;
};

function shape(r: EventRow): DirectoryRow {
  return {
    key: r.key, eventKey: r.eventKey, source: r.source, facultyName: r.facultyName, employeeId: r.employeeId, department: r.department,
    typeLabel: typeLabelOf(r), role: roleLabelOf(r), eventType: eventTypeLabel(r), requestStatus: r.requestStatus ?? "",
    year: yearOf(r.entry),
    ...(r.entry.certificateUrl ? { certificateUrl: r.entry.certificateUrl } : {}),
    ...(r.entry.brochureUrl ? { brochureUrl: r.entry.brochureUrl } : {}),
    cells: trainingCells(r.entry),
  };
}

export async function loadEventsDirectory(db: Firestore, user: ActingUser): Promise<DirectoryResponse> {
  const scope = scopeOf(user);
  const departments = scope === "DEPARTMENT" ? await ownDepartmentsOf(db, user) : scope === "COLLEGE" ? await allDepartmentNames(db, user.collegeId) : [];
  const [faculty, requests] = await Promise.all([
    loadFaculty(db, user.collegeId, scope, user, departments), loadRequests(db, user, scope),
  ]);
  const rows = mergeEvents(faculty, requests).sort((a, b) =>
    (b.entry.fromDate ?? "").localeCompare(a.entry.fromDate ?? "") || a.facultyName.localeCompare(b.facultyName));
  return { scope, columns: EVENT_COLUMNS, rows: rows.map(shape), counts: countEvents(rows) };
}
