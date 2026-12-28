// "III B.Tech. II Sem. CSE-D" for the students on a list of permission requests. Added to the RESPONSE only - nothing is
// saved - so requests raised before this get it too. The semester is the one running when the request was raised
// (the year on the request is from that day), else on its first day; unknown = left out.
import type { Firestore } from "firebase-admin/firestore";
import { formatShortCourseName, toRoman } from "@/lib/academic/format";
import { loadEffectiveTiming, semesterOnDate } from "@/lib/college/semester";
import type { CourseYearTiming } from "@/types";
import type { PermissionRequest } from "./types";

type Student = { department: string; year: number; section: string };

export function classLine(s: Student, course?: { name?: string; code?: string }, semesterInYear?: number): string {
  const short = formatShortCourseName(course?.name, course?.code);
  const year = short ? `${toRoman(s.year)} ${short.endsWith(".") ? short : `${short}.`}` : `${toRoman(s.year)} Year`;
  // A bare "A" says nothing on its own, so it carries the department.
  const section = s.section.length > 1 ? s.section : [s.department, s.section].filter(Boolean).join("-");
  return [year, semesterInYear ? `${toRoman(semesterInYear)} Sem.` : "", section].filter(Boolean).join(" ");
}

/** 1 for the first semester of the year, 2 for the second - however the course numbers them (1, 2 or 5, 6). */
export function semesterPosition(timing: Pick<CourseYearTiming, "semesters"> | null, dates: readonly Date[]): number | undefined {
  const numbers = (timing?.semesters ?? []).map((s) => s.semester).sort((a, b) => a - b);
  for (const date of dates) {
    const hit = semesterOnDate(timing, date);
    if (hit !== null) return numbers.indexOf(hit) + 1;
  }
  return undefined;
}

export async function withClassLabels(db: Firestore, collegeId: string, requests: PermissionRequest[]): Promise<PermissionRequest[]> {
  try {
    const college = db.collection("colleges").doc(collegeId);
    // Older requests did not record the course: take it from the student record, once per student.
    const missing = [...new Set(requests.flatMap((r) => r.payload.students).filter((s) => !s.courseId).map((s) => s.id))];
    const found = missing.length ? await db.getAll(...missing.map((id) => college.collection("students").doc(id)), { fieldMask: ["courseId"] }) : [];
    const courseOf = new Map(found.map((d) => [d.id, d.get("courseId") as string | undefined]));

    const courses = new Map<string, Promise<{ name?: string; code?: string } | undefined>>();
    const timings = new Map<string, Promise<CourseYearTiming | null>>();
    const cached = <T>(map: Map<string, Promise<T>>, key: string, load: () => Promise<T>) => map.get(key) ?? map.set(key, load()).get(key)!;

    return await Promise.all(requests.map(async (r) => ({
      ...r,
      payload: {
        ...r.payload,
        students: await Promise.all(r.payload.students.map(async (s) => {
          const courseId = s.courseId ?? courseOf.get(s.id);
          if (!courseId) return { ...s, classLabel: classLine(s) };
          const course = await cached(courses, courseId, async () => (await college.collection("courses").doc(courseId).get()).data() as { name?: string; code?: string } | undefined);
          const timing = await cached(timings, `${courseId}|${s.year}`, () => loadEffectiveTiming(db, collegeId, courseId, s.year));
          return { ...s, classLabel: classLine(s, course, semesterPosition(timing, [new Date(r.createdAt), new Date(r.payload.fromDate)])) };
        })),
      },
    })));
  } catch (err) {
    // A label is not worth losing the list over: the card falls back to year and section.
    console.error("[studentPermissions] class labels", err);
    return requests;
  }
}
