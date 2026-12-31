export const dynamic = "force-dynamic";

import { sharedGet, sharedSet } from "@/lib/cache/sharedCache";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { overviewAttendance } from "@/lib/students/hodStudentsOverviewServer";
import { hodStudentsForOverview } from "@/lib/students/hodPagedList";
import { studentEntryType } from "@/lib/students/principalView";
import { compareStudentsBySectionThenRoll } from "@/lib/students/listOrder";
import { ACTIVE_HOD_DEPT_COOKIE } from "@/lib/roles/activeHodDepartment";
import { fetchMatchingStudents } from "@/lib/students/paginatedList";
import { loadOnDutyDay } from "@/lib/studentAttendance/onDuty";
import { nowInIndia } from "@/lib/leave/dayCounter";
import { admissionTypeOf } from "@/lib/students/admissionType";
import { resolveRollupDepartmentNames } from "@/lib/students/departmentRollup";
import { hiddenKeysFor } from "@/lib/students/visibilityServer";
import type { DepartmentWithId } from "@/lib/college/academicStructure";

// The HOD Students page's overview, for the students its filters show (Department / branch / Course / Year - the same
// roster as the list): number cards, one card per section, and per student today's mark, semester %, mentor, mobile
// - for the table's columns and the quick filters. Attendance comes from the HOD dashboard's figures
// (today read fresh-ish, 60 s; semester kept 10 minutes), counted the same way as the reports.
// The Principal / VP (a College Admin is normalized to Principal) get the same overview over the whole college,
// narrowed by the Principal Students page's filters (Department rolled up like its list, branch, Course, Year).

const COLLEGE_WIDE = new Set(["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE"]);

async function collegeStudentsForOverview(db: FirebaseFirestore.Firestore, collegeId: string, params: URLSearchParams) {
  const collegeRef = db.collection("colleges").doc(collegeId);
  const picked = (params.get("department") ?? "").trim();
  const departments = picked
    ? await resolveRollupDepartmentNames(collegeRef,
      (await collegeRef.collection("departments").get()).docs.map((d) => ({ id: d.id, ...(d.data() as object) })) as DepartmentWithId[], picked)
    : [];
  const yearParam = params.get("year");
  const years = (params.get("years") ?? "").split(",").map(Number).filter((n) => Number.isFinite(n) && n > 0);
  return fetchMatchingStudents(collegeRef.collection("students"), {
    departments, coreDepartment: (params.get("coreDepartment") ?? "").trim(), course: (params.get("course") ?? "").trim(),
    year: yearParam && Number.isFinite(Number(yearParam)) ? Number(yearParam) : null, years, search: "", studentType: "",
  });
}

const LEFT = new Set(["DISCONTINUED", "GRADUATED", "TRANSFERRED", "PASSED_OUT"]);
const SHORT = 75;
const CRITICAL = 65;

type OverviewBody = { kpis: { noMobile: number }; students: Record<string, { mob: string }> };

// Student Data Visibility: the kept answer holds the mobile numbers; a role they are hidden from gets a copy without.
const withoutMobiles = (body: OverviewBody) => ({
  ...body,
  kpis: { ...body.kpis, noMobile: 0 },
  students: Object.fromEntries(Object.entries(body.students).map(([id, row]) => [id, { ...row, mob: "Hidden" }])),
});

// Kept 60 s per HOD + filter + Working-as pick (the page asks again on every Load / Refresh).
const cache = new Map<string, { at: number; body: unknown }>();

// A Lateral student (Student Type, or Admission Type, says Lateral) counts as Lateral Entry whatever quota they came in by
// (nothing stored changes); anyone else by the Admission Type saved, "Not set" when none.
const admissionOf = (s: { admissionType?: unknown; studentType?: unknown }) =>
  studentEntryType(s) === "Lateral" ? "Lateral" : String(s.admissionType ?? "").trim() || "Not set";

const genderOf = (g: unknown) => {
  const v = String(g ?? "").trim().toLowerCase();
  return v === "male" || v === "m" ? "M" : v === "female" || v === "f" ? "F" : "";
};

// true = hosteller, false = day scholar, null = not recorded (stored as a boolean, or "Yes"/"No" on older records).
const hostellerOf = (v: unknown): boolean | null => {
  if (typeof v === "boolean") return v;
  const t = String(v ?? "").trim().toLowerCase();
  return t === "yes" || t === "true" ? true : t === "no" || t === "false" ? false : null;
};

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE");
    const collegeWide = COLLEGE_WIDE.has(session.role);
    const db = getAdminDb();
    const params = new URL(request.url).searchParams;
    const { cookies } = await import("next/headers");
    const pick = (await cookies()).get(ACTIVE_HOD_DEPT_COOKIE)?.value ?? "";
    // College-wide: one answer per college + filter (every Principal / VP sees the same), kept 5 minutes.
    const cacheKey = collegeWide ? `${session.collegeId}|college|${params.toString()}` : `${session.collegeId}|${session.uid}|${pick}|${params.toString()}`;
    const ttlMs = collegeWide ? 300_000 : 60_000;
    const hideMobile = (await hiddenKeysFor(db, session.collegeId, session.role))?.has("mobileNo") === true;
    const reply = (body: unknown) => NextResponse.json(hideMobile ? withoutMobiles(body as OverviewBody) : body);
    const hit = cache.get(cacheKey);
    if (hit && Date.now() - hit.at < ttlMs && !process.env.FIRESTORE_EMULATOR_HOST) return reply(hit.body);
    // Another server instance may already have built it (this answer reads the whole roster): shared across instances.
    if (!process.env.FIRESTORE_EMULATOR_HOST) {
      const shared = await sharedGet<unknown>(cacheKey);
      if (shared) { cache.set(cacheKey, { at: Date.now(), body: shared }); return reply(shared); }
    }
    const [all, sectionSnap] = await Promise.all([
      collegeWide ? collegeStudentsForOverview(db, session.collegeId, params) : hodStudentsForOverview(db, session, params),
      db.collection("colleges").doc(session.collegeId).collection("sections").select("name", "department", "year", "courseId", "courseName", "facultyInchargeName").get(),
    ]);
    const students = all.filter((s) => !LEFT.has(String(s.status ?? "").toUpperCase())).sort(compareStudentsBySectionThenRoll);
    const sectionDoc = new Map(sectionSnap.docs.map((d) => [`${d.get("department")}|${Number(d.get("year"))}|${d.get("name")}`,
      { id: d.id, courseId: String(d.get("courseId") ?? ""), courseName: String(d.get("courseName") ?? ""), year: Number(d.get("year")), incharge: String(d.get("facultyInchargeName") ?? "") }]));
    const sectionIdOf = (s: { department?: string; year?: number; section?: string }) => (s.section ? sectionDoc.get(`${s.department}|${Number(s.year)}|${s.section}`)?.id ?? null : null);
    const usedSections = [...new Set(students.map(sectionIdOf).filter((x): x is string => !!x))];
    // Students with an approved permission (student permission or gate pass) covering today - one document.
    const onDuty = await loadOnDutyDay(db, session.collegeId, nowInIndia().dateISO);
    const att = await overviewAttendance(db, session.collegeId,
      [...sectionDoc.values()].filter((d) => usedSections.includes(d.id)),
      students.map((s) => ({ id: s.id, sectionId: sectionIdOf(s), dateOfJoining: (s as { dateOfJoining?: string }).dateOfJoining ?? null })), SHORT);
    const todayBy = att.today;
    const pctBy = att.pct;

    const k = { total: students.filter((s) => !(String(s.status ?? "").toUpperCase() === "DETAINED" && !s.section)).length, boys: 0, girls: 0, admission: {} as Record<string, number>, below75: 0, below65: 0, absentToday: 0, onDutyToday: 0, presentToday: 0, permissionToday: 0, absentWithoutPermissionToday: 0, noMobile: 0, noMentor: 0, noSection: 0 };
    const bySection = new Map<string, { key: string; name: string; department: string; year: number; strength: number; mentored: number }>();
    const rows: Record<string, { r: string; n: string; s: string; t: "P" | "A" | "OD" | null; p: number | null; m: string | null; mob: string; adm: string; g: string; h: boolean | null; y: number; k: string; pm: boolean; pp: string }> = {};
    for (const s of students) {
      // A detained student already taken out of their section (Unassigned) is not attending: listed, but kept out of every count.
      const outOfClass = String(s.status ?? "").toUpperCase() === "DETAINED" && !s.section;
      const g = genderOf(s.gender);
      if (outOfClass) {
        rows[s.id] = { r: String(s.rollNumber ?? ""), n: String(s.name ?? ""), s: "", t: null, p: null, m: (s as { mentorUid?: string; mentorName?: string }).mentorUid ? String((s as { mentorName?: string }).mentorName ?? "Assigned") : null, mob: String(s.mobileNo ?? "").trim(), adm: admissionOf(s), g, h: hostellerOf((s as { hosteller?: unknown }).hosteller), y: Number(s.year) || 0, k: "", pm: false, pp: "" };
        continue;
      }
      if (g === "M") k.boys += 1; else if (g === "F") k.girls += 1;
      const adm = admissionOf(s);
      k.admission[adm] = (k.admission[adm] ?? 0) + 1;
      const pct = pctBy[s.id] ?? null;
      if (pct != null && pct < SHORT) k.below75 += 1;
      if (pct != null && pct < CRITICAL) k.below65 += 1;
      const t = todayBy[s.id] ?? null;
      if (t === "A") k.absentToday += 1;
      if (t === "OD") k.onDutyToday += 1;
      const cover = Object.values(onDuty?.byStudent[s.id] ?? {});
      const pm = t === "OD" || cover.length > 0;
      // Which periods the permission covers, for the list: "All day" or "Periods 5, 6, 7".
      const periods = [...new Set(cover.flatMap((p) => (p === "ALL" ? [] : p)))].sort((a, b) => a - b);
      const pp = cover.includes("ALL") ? "All day" : periods.length ? `Period${periods.length > 1 ? "s" : ""} ${periods.join(", ")}` : "";
      if (pm) k.permissionToday += 1;
      if (t === "P") k.presentToday += 1;
      if (t === "A" && !pm) k.absentWithoutPermissionToday += 1;
      const mob = String(s.mobileNo ?? "").trim();
      const mentor = (s as { mentorUid?: string; mentorName?: string }).mentorUid ? String((s as { mentorName?: string }).mentorName ?? "Assigned") : null;
      if (!mob) k.noMobile += 1;
      if (!mentor) k.noMentor += 1;
      if (!s.section) k.noSection += 1;
      else {
        const key = `${s.department}|${Number(s.year)}|${s.section}`;
        const cur = bySection.get(key) ?? { key, name: String(s.section), department: String(s.department ?? ""), year: Number(s.year), strength: 0, mentored: 0 };
        cur.strength += 1;
        if (mentor) cur.mentored += 1;
        bySection.set(key, cur);
      }
      rows[s.id] = { r: String(s.rollNumber ?? ""), n: String(s.name ?? ""), s: String(s.section ?? ""), t, p: pct, m: mentor, mob, adm, g, h: hostellerOf((s as { hosteller?: unknown }).hosteller), y: Number(s.year) || 0, k: s.section ? `${s.department}|${Number(s.year)}|${s.section}` : "", pm, pp };
    }

    const sections = [...bySection.values()]
      .sort((a, b) => a.department.localeCompare(b.department) || a.year - b.year || a.name.localeCompare(b.name, undefined, { numeric: true }))
      .map((s) => {
        const doc = sectionDoc.get(s.key);
        const stat = doc ? att.section[doc.id] : undefined;
        return {
          ...s,
          todayPct: stat?.todayPct ?? null,
          semesterPct: stat?.pct ?? null,
          below: stat?.below ?? 0,
          below65: stat?.below65 ?? 0,
          semester: stat?.semester ?? null,
          courseName: doc?.courseName ?? "",
          incharge: doc?.incharge ?? "",
        };
      });

    const body = { kpis: k, sections, students: rows, order: students.map((s) => s.id) };
    cache.set(cacheKey, { at: Date.now(), body });
    void sharedSet(cacheKey, body, ttlMs, [`students:${session.collegeId}`]);
    if (cache.size > 200) cache.delete(cache.keys().next().value!);
    return reply(body);
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/hod/students-overview GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
