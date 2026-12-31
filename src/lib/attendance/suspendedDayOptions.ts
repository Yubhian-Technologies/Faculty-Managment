import type { Firestore } from "firebase-admin/firestore";
import { facultyGroupsOn } from "@/lib/faculty/facultyGroupsSwitch";
import { isNonTeachingFaculty } from "@/lib/faculty/facultyGroup";
import { staffGroupOf } from "@/lib/supportingStaff/staffGroup";
import { supportingStaffDisplayName } from "@/lib/supportingStaff/supportingStaffDisplayName";
import { istDateKey } from "./istTime";

export interface SuspensionPerson { uid: string; name: string; department: string; employeeId: string; kind: "FACULTY" | "SUPPORTING" }
/** A date to start from: a declared holiday or an Academic Calendar line. */
export interface SuspensionSuggestion { date: string; label: string; source: "HOLIDAY" | "CALENDAR" }

const LEFT = new Set(["RESIGNED", "RETIRED", "INACTIVE", "INTERVIEW_DONE"]);

type Person = { userUid?: string; legalName?: string; name?: string; nameAsPerPan?: string; department?: string; employeeId?: string; status?: string };

/**
 * Who can be listed (working faculty and supporting staff with a login who check in themselves - not the
 * office-managed groups) and the coming holidays / calendar lines.
 */
export async function loadSuspensionOptions(db: Firestore, collegeId: string, today: string): Promise<{ people: SuspensionPerson[]; suggestions: SuspensionSuggestion[] }> {
  const college = db.collection("colleges").doc(collegeId);
  const [faculty, staff, holidays, calendars, groups] = await Promise.all([
    college.collection("facultyMembers").get(),
    college.collection("supportingStaff").get(),
    college.collection("holidays").get(),
    college.collection("academicCalendars").get(),
    facultyGroupsOn(db, collegeId),
  ]);

  const people: SuspensionPerson[] = [];
  const add = (p: Person, name: string, kind: SuspensionPerson["kind"]) => {
    if (!p.userUid || LEFT.has(p.status ?? "")) return;
    people.push({ uid: p.userUid, name, department: p.department ?? "", employeeId: p.employeeId ?? "", kind });
  };
  for (const d of faculty.docs) {
    const p = d.data() as Person;
    if (groups && isNonTeachingFaculty(d.data(), true)) continue;
    add(p, p.legalName || p.name || p.nameAsPerPan || "", "FACULTY");
  }
  for (const d of staff.docs) {
    const p = d.data() as Person;
    if (groups && staffGroupOf(d.data()) === "ADMIN") continue;
    add(p, supportingStaffDisplayName(p as Parameters<typeof supportingStaffDisplayName>[0]), "SUPPORTING");
  }
  people.sort((a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name));

  const suggestions: SuspensionSuggestion[] = [];
  for (const d of holidays.docs) {
    const h = d.data() as { date?: { toDate(): Date }; name?: string };
    const date = h.date?.toDate ? istDateKey(h.date.toDate()) : "";
    if (date >= today) suggestions.push({ date, label: h.name || "Holiday", source: "HOLIDAY" });
  }
  for (const d of calendars.docs) {
    const semesters = (d.data() as { semesters?: { rows?: { description?: string; from?: string }[] }[] }).semesters ?? [];
    for (const row of semesters.flatMap((s) => s.rows ?? [])) {
      if (row.from && row.from >= today) suggestions.push({ date: row.from, label: row.description || "Calendar", source: "CALENDAR" });
    }
  }
  const unique = new Map(suggestions.map((s) => [`${s.date}|${s.label}`, s]));
  return { people, suggestions: [...unique.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 100) };
}
