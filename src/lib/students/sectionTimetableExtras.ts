import type { Firestore } from "firebase-admin/firestore";
import { DEFAULT_TIMETABLE_RULES } from "@/types";
import { SECTION_TIMETABLE_TTL_MS } from "@/lib/students/sectionTimetableData";
import type { Department, Section, TeachingAssignment, TimetableRules } from "@/types";

// What the student's weekly timetable view still reads for a section beyond the shared `sectionCore`
// (lib/students/sectionCore.ts): the section's teaching assignments, every department and the timetable rules.
// Exactly the copy `getSectionTimetableData` kept for these three - per server instance, 60 seconds, one in-flight load
// shared by concurrent callers - so this part of the route behaves as before. (Sharing it across instances is a later step.)

export interface SectionTimetableExtras {
  departments: Department[];
  timetableRules: TimetableRules;
  assignments: (TeachingAssignment & { id: string })[];
}

const cache = new Map<string, { at: number; value: Promise<SectionTimetableExtras> }>();

async function load(db: Firestore, collegeId: string, section: Section & { id: string }): Promise<SectionTimetableExtras> {
  const collegeRef = db.collection("colleges").doc(collegeId);
  const [assignmentsSnap, deptsSnap, rulesSnap] = await Promise.all([
    collegeRef.collection("teachingAssignments").where("sectionId", "==", section.id).get(),
    collegeRef.collection("departments").get(),
    collegeRef.collection("settings").doc("timetableRules").get(),
  ]);
  return {
    departments: deptsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as Department),
    timetableRules: rulesSnap.exists ? { ...DEFAULT_TIMETABLE_RULES, ...(rulesSnap.data() as Partial<TimetableRules>) } : DEFAULT_TIMETABLE_RULES,
    assignments: assignmentsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as TeachingAssignment & { id: string }),
  };
}

export function getSectionTimetableExtras(db: Firestore, collegeId: string, section: Section & { id: string }): Promise<SectionTimetableExtras> {
  const key = `${collegeId}/${section.id}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < SECTION_TIMETABLE_TTL_MS) return hit.value;
  const value = load(db, collegeId, section);
  cache.set(key, { at: Date.now(), value });
  value.catch(() => { if (cache.get(key)?.value === value) cache.delete(key); });
  return value;
}

export function clearSectionTimetableExtrasCache(): void {
  cache.clear();
}
