import type { Firestore } from "firebase-admin/firestore";
import type { HolidayAudience, HolidayCategory } from "@/types";
import { batchNotify } from "@/lib/notify";
import { classScopeOf, holidayAppliesToClass, holidayAppliesToFaculty, holidayScopeLabel, isScopedHoliday, type HolidayScopeFields } from "@/lib/college/holidayScope";

// Tells people a holiday has been declared, in their notification bell - only the people the day is off for:
//   - whole college: every active login (faculty, staff, students); "Students only" holidays and students-only
//     class suspensions reach students alone;
//   - only some years / branches (lib/college/holidayScope.ts): the students of a matching class, and - unless
//     it is students-only - the faculty of a branch it names (the same rules attendance / leave use).
// Never throws - the holiday is already saved, a failed notification must not undo it.

const HEADLINE: Record<HolidayCategory, string> = {
  REGULAR: "Holiday declared",
  BRIDGE: "Compensatory holiday declared",
  CLASS_SUSPENDED: "Classwork suspended",
};

function longDate(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", {
    weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
  });
}

export interface ScopedStudent { uid?: string; year?: number; department?: string; secondaryDepartment?: string; section?: string }
export interface ScopedSection { year?: number; department?: string; name?: string; secondaryDepartments?: string[] }
export interface ScopedFaculty { userUid?: string; department?: string }

/**
 * Login uids a SCOPED holiday is for. A student's class is their current section, found the way
 * findCurrentSectionDoc finds it (own department + section + year, else the secondary department; ambiguous =
 * none), falling back to the student's own year / department - same as ownClassScope. Pure.
 */
export function scopedHolidayRecipients(
  holiday: HolidayScopeFields,
  students: ScopedStudent[],
  sections: ScopedSection[],
  faculty: ScopedFaculty[]
): string[] {
  const byKey = new Map<string, ScopedSection[]>();
  for (const s of sections) {
    const key = `${s.department}|${s.name}|${Number(s.year)}`;
    byKey.set(key, [...(byKey.get(key) ?? []), s]);
  }
  const sectionOf = (st: ScopedStudent): ScopedSection | null => {
    const own = byKey.get(`${st.department}|${st.section}|${Number(st.year)}`) ?? [];
    if (own.length === 1) return own[0];
    if (own.length > 1 || !st.secondaryDepartment) return null;
    const other = byKey.get(`${st.secondaryDepartment}|${st.section}|${Number(st.year)}`) ?? [];
    return other.length === 1 ? other[0] : null;
  };

  const uids = new Set<string>();
  for (const st of students) {
    if (!st.uid) continue;
    const sec = st.section ? sectionOf(st) : null;
    const who = sec
      ? classScopeOf(sec)
      : classScopeOf({ year: st.year, department: st.department, secondaryDepartments: st.secondaryDepartment ? [st.secondaryDepartment] : [] });
    if (holidayAppliesToClass(holiday, who)) uids.add(st.uid);
  }
  for (const f of faculty) {
    if (f.userUid && holidayAppliesToFaculty(holiday, f.department)) uids.add(f.userUid);
  }
  return [...uids];
}

export async function notifyHolidayDeclared(
  db: Firestore,
  collegeId: string,
  holiday: { name: string; dateKey: string; category: HolidayCategory; appliesTo: HolidayAudience; years?: number[]; departments?: string[] }
): Promise<void> {
  try {
    const studentsOnly = holiday.appliesTo === "STUDENTS";
    const college = db.collection("colleges").doc(collegeId);
    const usersSnap = await college.collection("users").select("role", "isActive").get();
    const active = new Map(usersSnap.docs
      .filter((d) => (d.data() as { isActive?: boolean }).isActive !== false)
      .map((d) => [d.id, (d.data() as { role?: string }).role ?? ""]));

    let toUids: string[];
    if (isScopedHoliday(holiday)) {
      const [studentsSnap, sectionsSnap, facultySnap] = await Promise.all([
        college.collection("students").select("uid", "year", "department", "secondaryDepartment", "section").get(),
        college.collection("sections").select("year", "department", "name", "secondaryDepartments").get(),
        studentsOnly ? null : college.collection("facultyMembers").select("userUid", "department").get(),
      ]);
      toUids = scopedHolidayRecipients(
        holiday,
        studentsSnap.docs.map((d) => d.data() as ScopedStudent),
        sectionsSnap.docs.map((d) => d.data() as ScopedSection),
        facultySnap ? facultySnap.docs.map((d) => d.data() as ScopedFaculty) : []
      ).filter((uid) => active.has(uid));
    } else {
      toUids = [...active].filter(([, role]) => (studentsOnly ? role === "STUDENT" : true)).map(([uid]) => uid);
    }

    const what = holiday.category === "CLASS_SUSPENDED" ? "Classes are suspended" : "Holiday";
    const forWhom = [holidayScopeLabel(holiday), studentsOnly ? "students only" : ""].filter(Boolean).join(", ");
    await batchNotify(
      db, collegeId, toUids, "HOLIDAY_DECLARED",
      HEADLINE[holiday.category],
      `${what} on ${longDate(holiday.dateKey)}: ${holiday.name}${forWhom ? ` (${forWhom})` : ""}.`
    );
  } catch (err) {
    console.error("[notifyHolidayDeclared]", err);
  }
}
