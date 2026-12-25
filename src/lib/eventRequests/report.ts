import {
  TRAINING_BENEFICIARY_TYPE_LABELS, TRAINING_ENTRY_TYPE_LABELS, TRAINING_PARTICIPATION_ROLE_LABELS, TRAINING_PROGRAM_MODE_LABELS,
} from "@/types";
import { roleOf } from "./role";
import { budgetTotal } from "./types";
import { EVENT_REQUEST_STAGE_LABELS, EVENT_SCOPE_LABELS, EVENT_TYPE_LABELS, type EventRequest, type EventRequestStage } from "./types";

// Pure builders for the Event Requests report (Excel / PDF). No I/O: the screen feeds them the requests it loaded.
// A request is in the report when its event overlaps the chosen range (start..end inclusive, YYYY-MM-DD).

export type StatusFilter = "APPROVED" | "ALL";

export interface ReportFilter { from: string; to: string; status: StatusFilter }

export const overlapsRange = (r: Pick<EventRequest, "payload">, from: string, to: string) =>
  r.payload.startDate <= to && r.payload.endDate >= from;

export function selectForReport(requests: readonly EventRequest[], f: ReportFilter): EventRequest[] {
  return requests
    .filter((r) => overlapsRange(r, f.from, f.to) && (f.status === "ALL" || r.status === "APPROVED"))
    .sort((a, b) => a.payload.startDate.localeCompare(b.payload.startDate) || a.payload.facultyName.localeCompare(b.payload.facultyName));
}

/** Calendar days an event runs, both ends counted. */
export function eventDays(startDate: string, endDate: string): number {
  const ms = Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`);
  return Math.max(1, Math.round(ms / 86_400_000) + 1);
}

const typeOf = (r: EventRequest) => r.payload.eventType ?? "EXTERNAL";

export function statusText(r: EventRequest): string {
  switch (r.status) {
    case "APPROVED": return "Approved";
    case "REJECTED": return "Rejected";
    case "CANCELLED": return "Withdrawn";
    case "REVOKED": return "Revoked";
    default: {
      const stage = r.chain[r.stageIndex] as EventRequestStage | undefined;
      return stage ? `Pending at ${EVENT_REQUEST_STAGE_LABELS[stage] ?? stage}` : "Pending";
    }
  }
}

/** Approved events only: "Upcoming" until the last day has passed, then "Completed". `today` is the IST date. */
export const progressText = (r: EventRequest, today: string) =>
  r.status !== "APPROVED" ? "-" : r.payload.endDate < today ? "Completed" : r.payload.startDate > today ? "Upcoming" : "Ongoing";

/** Resource persons (industry experts) of a request: the profile entry's list; an older request kept its own guest list. */
export function resourcePersons(r: EventRequest): string[] {
  const t = r.payload.training;
  if (t) return (t.resourcePersonsDetails ?? []).map((d) => String(d)).filter(Boolean);
  return r.payload.noGuests ? [] : (r.payload.guests ?? []).map((g) => [g.name, g.designation, g.organization].filter(Boolean).join(", "));
}

export const resourcePersonCount = (r: EventRequest) => r.payload.training?.numberOfResourcePersons ?? resourcePersons(r).length;

export const programTypeText = (r: EventRequest) => {
  const t = r.payload.training;
  if (!t) return "-";
  return t.type === "OTHER" && t.pleaseSpecifyType ? t.pleaseSpecifyType : TRAINING_ENTRY_TYPE_LABELS[t.type] ?? t.type;
};

export const REGISTER_HEADERS = [
  "S.No", "Faculty", "Department", "Type of Event", "Type of Program", "Name of Event", "National / International", "From", "To", "Days", "Place",
  "Mode of the Program", "Participated / Conducted", "Beneficiaries", "Total Count", "Number of Weeks", "Number of Resource Persons", "Resource Persons", "Total Budget (Rs.)",
  "Request Status", "Event Status", "Report Submitted", "Raised On",
];

export function registerRows(requests: readonly EventRequest[], today: string): (string | number)[][] {
  return requests.map((r, i) => {
    const p = r.payload;
    const t = p.training;
    const role = roleOf(r);
    return [
      i + 1, r.requesterName || p.facultyName, p.department, EVENT_TYPE_LABELS[typeOf(r)], programTypeText(r), p.title, p.eventScope ? EVENT_SCOPE_LABELS[p.eventScope] : "-",
      p.startDate, p.endDate, eventDays(p.startDate, p.endDate), p.venue,
      t?.modeOfTheProgram ? TRAINING_PROGRAM_MODE_LABELS[t.modeOfTheProgram] : "-",
      role ? TRAINING_PARTICIPATION_ROLE_LABELS[role] : "-",
      t?.beneficiaries ? TRAINING_BENEFICIARY_TYPE_LABELS[t.beneficiaries] : "-", t?.beneficiaries ? t.totalCount ?? 0 : "-",
      t?.numberOfWeeks ?? "-",
      t ? resourcePersonCount(r) : "-", resourcePersons(r).join("; ") || "-",
      p.budgetItems?.length ? budgetTotal(p.budgetItems) : p.estimatedBudget ?? "-",
      statusText(r), progressText(r, today), r.status === "APPROVED" ? (p.report ? "Yes" : "No") : "-", r.createdAt.slice(0, 10),
    ];
  });
}

export const FACULTY_SUMMARY_HEADERS = [
  "S.No", "Faculty", "Department", "External Events Attended", "Internal Events Conducted", "Total Events", "Total Days", "Reports Submitted", "Resource Persons Invited",
];

/** One row per faculty member: how many events they went for / ran, and for how many days. Rows are sorted by department, then name. */
export function facultySummaryRows(requests: readonly EventRequest[]): (string | number)[][] {
  const by = new Map<string, { name: string; dept: string; ext: number; int: number; days: number; reports: number; guests: number }>();
  for (const r of requests) {
    const row = by.get(r.requesterUid) ?? { name: r.requesterName || r.payload.facultyName, dept: r.payload.department, ext: 0, int: 0, days: 0, reports: 0, guests: 0 };
    if (typeOf(r) === "INTERNAL") row.int++; else row.ext++;
    row.guests += resourcePersonCount(r);
    row.days += eventDays(r.payload.startDate, r.payload.endDate);
    if (r.payload.report) row.reports++;
    by.set(r.requesterUid, row);
  }
  return Array.from(by.values())
    .sort((a, b) => a.dept.localeCompare(b.dept) || a.name.localeCompare(b.name))
    .map((v, i) => [i + 1, v.name, v.dept, v.ext, v.int, v.ext + v.int, v.days, v.reports, v.guests]);
}

export const DEPARTMENT_SUMMARY_HEADERS = ["S.No", "Department", "Faculty Involved", "External Events", "Internal Events", "Total Events", "Resource Persons Invited"];

export function departmentSummaryRows(requests: readonly EventRequest[]): (string | number)[][] {
  const by = new Map<string, { people: Set<string>; ext: number; int: number; guests: number }>();
  for (const r of requests) {
    const row = by.get(r.payload.department) ?? { people: new Set<string>(), ext: 0, int: 0, guests: 0 };
    row.people.add(r.requesterUid);
    if (typeOf(r) === "INTERNAL") row.int++; else row.ext++;
    row.guests += resourcePersonCount(r);
    by.set(r.payload.department, row);
  }
  return Array.from(by.entries()).sort(([a], [b]) => a.localeCompare(b))
    .map(([dept, v], i) => [i + 1, dept, v.people.size, v.ext, v.int, v.ext + v.int, v.guests]);
}

/** The few numbers printed at the top of the report. */
export function overviewLines(requests: readonly EventRequest[]): [string, number][] {
  const internal = requests.filter((r) => typeOf(r) === "INTERNAL");
  return [
    ["Total Events", requests.length],
    ["Internal Events Conducted", internal.length],
    ["External Events Attended", requests.length - internal.length],
    ["National Events", requests.filter((r) => r.payload.eventScope === "NATIONAL").length],
    ["International Events", requests.filter((r) => r.payload.eventScope === "INTERNATIONAL").length],
    ["Faculty Involved", new Set(requests.map((r) => r.requesterUid)).size],
    ["Resource Persons Invited", requests.reduce((n, r) => n + resourcePersonCount(r), 0)],
    ["Participation Reports Submitted", requests.filter((r) => !!r.payload.report).length],
  ];
}

/** First and last day of a "YYYY-MM" month. */
export function monthRange(month: string): { from: string; to: string } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return null;
  const y = Number(m[1]); const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return null;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}
