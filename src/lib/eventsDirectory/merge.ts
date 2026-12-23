import type { TrainingEntry } from "@/types";
import { buildTrainingEntry, entryIdOf } from "@/lib/eventRequests/profileEntry";
import { EVENT_TYPE_LABELS, type EventRequest } from "@/lib/eventRequests/types";
import type { EventRow, EventSource } from "./types";

// Pure: merges the events people added to their profile (FDPs, Workshops, MOOCs, Certifications) with approved event
// requests. An event on both sides (profile entry id "event-request-<id>") is ONE row.

export interface FacultySource {
  facultyId: string;
  userUid?: string;
  name: string;
  employeeId: string;
  department: string;
  entries: TrainingEntry[];
}

const REQUEST_PREFIX = "event-request-";

/** A request that has no profile details (older ones) still shows, with what it does carry. */
function fallbackEntry(req: EventRequest): TrainingEntry {
  const p = req.payload;
  return JSON.parse(JSON.stringify({
    id: entryIdOf(req.id), type: "OTHER", pleaseSpecifyType: "Event",
    titleOfTheProgram: p.title, nameOfTheFacultyCoordinator: "",
    fromDate: p.startDate, toDate: p.endDate,
    ...(p.eventScope ? { nationalInternational: p.eventScope } : {}), place: p.venue,
    ...(p.brochureUrl ? { brochureUrl: p.brochureUrl } : {}),
  })) as TrainingEntry;
}

export function mergeEvents(faculty: readonly FacultySource[], requests: readonly EventRequest[]): EventRow[] {
  const approved = new Map(requests.filter((r) => r.status === "APPROVED").map((r) => [r.id, r]));
  const byUid = new Map(faculty.filter((f) => f.userUid).map((f) => [f.userUid as string, f]));
  const rows: EventRow[] = [];
  const onProfile = new Set<string>();

  for (const f of faculty) {
    f.entries.forEach((entry, i) => {
      const reqId = entry.id?.startsWith(REQUEST_PREFIX) ? entry.id.slice(REQUEST_PREFIX.length) : undefined;
      const req = reqId ? approved.get(reqId) : undefined;
      if (req) onProfile.add(req.id);
      const source: EventSource = req ? "BOTH" : "PROFILE";
      rows.push({
        key: `${f.facultyId}:${entry.id ?? i}`,
        eventKey: entry.id ?? `${f.facultyId}:${i}`,
        source,
        facultyId: f.facultyId, facultyName: f.name, employeeId: f.employeeId, department: f.department,
        entry,
        ...(req ? { requestId: req.id, eventType: req.payload.eventType ?? "EXTERNAL", requestStatus: "Approved" } : {}),
      });
    });
  }

  for (const req of approved.values()) {
    if (onProfile.has(req.id)) continue;
    const f = byUid.get(req.requesterUid);
    rows.push({
      key: `request:${req.id}`, eventKey: entryIdOf(req.id), source: "REQUEST",
      facultyId: f?.facultyId ?? "", facultyName: req.requesterName || req.payload.facultyName,
      employeeId: f?.employeeId ?? "", department: f?.department || req.payload.department,
      entry: buildTrainingEntry(req, f?.facultyId) ?? fallbackEntry(req),
      requestId: req.id, eventType: req.payload.eventType ?? "EXTERNAL", requestStatus: "Approved",
    });
  }
  return rows;
}

export const eventTypeLabel = (row: EventRow) => (row.eventType ? EVENT_TYPE_LABELS[row.eventType] : "");
