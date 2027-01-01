import type { Firestore } from "firebase-admin/firestore";
import { codeOf, departmentCodes, receiptClassLine } from "@/lib/fees/classLine";

// "II B.Tech. CSE - A": year of study, the course's short name, the department's code (its name when it has none) and
// the section - how faculty screens name a student's class.

export interface ClassIdentity { year?: number | null; courseId?: string | null; department?: string; section?: string }

export async function classLabeller(db: Firestore, collegeId: string): Promise<(c: ClassIdentity) => string> {
  const [courses, codes] = await Promise.all([
    db.collection("colleges").doc(collegeId).collection("courses").select("name").get(),
    departmentCodes(db, collegeId),
  ]);
  const courseName = new Map(courses.docs.map((d) => [d.id, String(d.get("name") ?? "")]));
  return (c) => {
    const line = receiptClassLine(c.year, c.courseId ? courseName.get(c.courseId) : undefined, codeOf(codes, c.department), c.department);
    return c.section ? `${line} - ${c.section}` : line;
  };
}
