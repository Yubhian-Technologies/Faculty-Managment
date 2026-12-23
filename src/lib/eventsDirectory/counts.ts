import { TRAINING_ENTRY_TYPE_LABELS, TRAINING_PARTICIPATION_ROLE_LABELS } from "@/types";
import type { CountLine, DepartmentCount, DirectoryCounts, EventRow, PersonCount } from "./types";

// Pure counts over merged rows. Only types that have a count are listed.

export const typeLabelOf = (r: EventRow) =>
  r.entry.type === "OTHER" && r.entry.pleaseSpecifyType ? r.entry.pleaseSpecifyType : TRAINING_ENTRY_TYPE_LABELS[r.entry.type] ?? r.entry.type;

export const roleLabelOf = (r: EventRow) =>
  r.entry.participatedOrConducted ? TRAINING_PARTICIPATION_ROLE_LABELS[r.entry.participatedOrConducted] : "";

function tally(labels: Iterable<string>): CountLine[] {
  const m = new Map<string, number>();
  for (const l of labels) if (l) m.set(l, (m.get(l) ?? 0) + 1);
  return Array.from(m, ([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export function countEvents(rows: readonly EventRow[]): DirectoryCounts {
  // Distinct events (a co-conducted event appears on several profiles).
  const distinct = new Map<string, EventRow>();
  for (const r of rows) if (!distinct.has(r.eventKey)) distinct.set(r.eventKey, r);

  const deptRows = new Map<string, Map<string, EventRow>>();
  const deptPeople = new Map<string, Set<string>>();
  for (const r of rows) {
    const d = r.department || "-";
    if (!deptRows.has(d)) { deptRows.set(d, new Map()); deptPeople.set(d, new Set()); }
    if (!deptRows.get(d)!.has(r.eventKey)) deptRows.get(d)!.set(r.eventKey, r);
    deptPeople.get(d)!.add(r.facultyId || r.facultyName);
  }
  const byDepartment: DepartmentCount[] = Array.from(deptRows, ([department, evs]) => ({
    department, total: evs.size, people: deptPeople.get(department)!.size, byType: tally(Array.from(evs.values(), typeLabelOf)),
  })).sort((a, b) => a.department.localeCompare(b.department));

  const people = new Map<string, EventRow[]>();
  for (const r of rows) {
    const k = r.facultyId || `n:${r.facultyName}`;
    people.set(k, [...(people.get(k) ?? []), r]);
  }
  const byPerson: PersonCount[] = Array.from(people.values(), (rs) => ({
    name: rs[0].facultyName, employeeId: rs[0].employeeId, department: rs[0].department,
    total: rs.length, byType: tally(rs.map(typeLabelOf)),
  })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

  const events = Array.from(distinct.values());
  return {
    total: events.length,
    byType: tally(events.map(typeLabelOf)),
    byRole: tally(events.map(roleLabelOf)),
    byDepartment, byPerson,
  };
}
