import type { Firestore } from "firebase-admin/firestore";
import { notifyRole } from "@/lib/notify";
import { locationDoc, resolveCollegeSummary } from "@/lib/sports/server";
import type { Section, SportsEvent, SportsEventParticipant, StudentRecord } from "@/types";

export interface ParticipantTarget {
  collegeId: string;
  studentId: string;
}

/**
 * Adds student participants (enrolled or looked up across location colleges) to a sports event,
 * resolving each student's Section & Class Teacher, setting initial status = `PENDING_VP`,
 * and notifying each student's own college Vice Principal.
 */
export async function upsertEventParticipants(params: {
  db: Firestore;
  event: SportsEvent;
  targets: ParticipantTarget[];
  allowedCollegeIds: string[];
}): Promise<{ added: SportsEventParticipant[]; skipped: { studentId: string; reason: string }[] }> {
  const { db, event, targets, allowedCollegeIds } = params;
  const loc = locationDoc(db, event.locationId);
  const now = new Date();
  const added: SportsEventParticipant[] = [];
  const skipped: { studentId: string; reason: string }[] = [];
  const vpNotifiedColleges = new Set<string>();

  for (const t of targets) {
    const collegeId = String(t.collegeId ?? "").trim();
    const studentId = String(t.studentId ?? "").trim();
    if (!collegeId || !studentId) continue;

    if (!allowedCollegeIds.includes(collegeId)) {
      skipped.push({ studentId, reason: "Student's college does not participate in this game." });
      continue;
    }

    const docId = `${event.id}__${collegeId}__${studentId}`;
    const existingSnap = await loc.collection("sportsEventParticipants").doc(docId).get();
    if (existingSnap.exists) {
      const existingData = existingSnap.data() as SportsEventParticipant;
      if (existingData.status !== "REJECTED") {
        skipped.push({ studentId, reason: "Already assigned to this event." });
        continue;
      }
    }

    const [collegeSummary, studentSnap] = await Promise.all([
      resolveCollegeSummary(db, collegeId),
      db.collection("colleges").doc(collegeId).collection("students").doc(studentId).get(),
    ]);
    if (!collegeSummary || !studentSnap.exists) {
      skipped.push({ studentId, reason: "Student record not found." });
      continue;
    }
    const student = studentSnap.data() as StudentRecord;
    if (student.status && student.status !== "REGULAR") {
      skipped.push({ studentId, reason: "Student is not active/regular." });
      continue;
    }

    const secSnap = await db
      .collection("colleges")
      .doc(collegeId)
      .collection("sections")
      .where("department", "==", student.department)
      .where("year", "==", student.year)
      .where("name", "==", student.section)
      .limit(5)
      .get();
    const matchedSectionDoc =
      secSnap.docs.find((d) => !student.courseId || (d.data() as Section).courseId === student.courseId) ??
      secSnap.docs[0];
    const sectionData = matchedSectionDoc?.data() as Section | undefined;

    const participant: Omit<SportsEventParticipant, "createdAt" | "updatedAt"> & {
      createdAt: Date;
      updatedAt: Date;
    } = {
      id: docId,
      locationId: event.locationId,
      eventId: event.id,
      eventTitle: event.title,
      gameId: event.gameId,
      gameName: event.gameName,
      fromDate: event.fromDate,
      toDate: event.toDate,
      ...(event.venue ? { venue: event.venue } : {}),
      collegeId: collegeSummary.id,
      collegeName: collegeSummary.name,
      studentId,
      rollNumber: student.rollNumber,
      studentName: student.name,
      department: student.department,
      year: student.year,
      sectionId: matchedSectionDoc?.id ?? "",
      sectionName: student.section,
      ...(sectionData?.facultyInchargeUid
        ? {
            classTeacherId: sectionData.facultyInchargeUid,
            classTeacherUid: sectionData.facultyInchargeUid,
            classTeacherName: sectionData.facultyInchargeName ?? "",
          }
        : {}),
      status: "PENDING_VP",
      createdAt: now,
      updatedAt: now,
    };

    await loc.collection("sportsEventParticipants").doc(docId).set(participant);
    added.push({ ...participant, createdAt: now.toISOString(), updatedAt: now.toISOString() });
    vpNotifiedColleges.add(collegeSummary.id);
  }

  await Promise.all(
    Array.from(vpNotifiedColleges).map((cid) =>
      notifyRole(
        db,
        cid,
        "VICE_PRINCIPAL",
        "SPORTS_EVENT_APPROVAL",
        "Sports Event Approval Needed",
        `Students from your college were nominated for "${event.title}" (${event.gameName}: ${event.fromDate} to ${event.toDate}).`,
        "/vice-principal/sports-approvals"
      )
    )
  );

  return { added, skipped };
}

