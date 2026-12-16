export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getFacultyIdCandidates } from "@/lib/faculty/resolveFacultyMemberId";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { notify } from "@/lib/notify";
import { expandEventDates, nextBudgetStatus, nextParticipantStatus } from "@/lib/sports/logic";
import {
  failSportsApi,
  locationDoc,
  resolveCollegeSummary,
  resolveUserDisplayName,
} from "@/lib/sports/server";
import { addOnDutyInTx, applyOnDutyToExistingSessions } from "@/lib/studentAttendance/onDuty";
import type { Section, SportsEvent, SportsEventParticipant } from "@/types";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("VICE_PRINCIPAL", "PANEL_MEMBER", "HOD");
    const { id } = await params;
    const body = (await readJsonBody(request)) as {
      kind?: "BUDGET" | "PARTICIPANT";
      decision?: "APPROVED" | "REJECTED";
      remarks?: string;
    };

    const kind = body.kind;
    const decision = body.decision;
    const remarks = String(body.remarks ?? "").trim();

    if ((kind !== "BUDGET" && kind !== "PARTICIPANT") || (decision !== "APPROVED" && decision !== "REJECTED")) {
      return NextResponse.json({ error: "Valid kind (BUDGET/PARTICIPANT) and decision (APPROVED/REJECTED) are required." }, { status: 400 });
    }

    const db = getAdminDb();
    const college = await resolveCollegeSummary(db, session.collegeId);
    if (!college || !college.locationId) {
      return NextResponse.json({ error: "College is not mapped to a location." }, { status: 400 });
    }

    const loc = locationDoc(db, college.locationId);
    const actorName = await resolveUserDisplayName(db, college.id, session.uid, session.email);
    const nowIso = new Date().toISOString();

    if (kind === "BUDGET") {
      if (session.role !== "VICE_PRINCIPAL") {
        return NextResponse.json({ error: "Event budgets can only be approved or rejected by Vice Principal." }, { status: 403 });
      }
      const eventRef = loc.collection("sportsEvents").doc(id);
      const eventSnap = await eventRef.get();
      if (!eventSnap.exists) {
        return NextResponse.json({ error: "Sports event not found." }, { status: 404 });
      }
      const event = { ...(eventSnap.data() as SportsEvent), id: eventSnap.id };
      if (event.budgetApproval.collegeId !== college.id && event.createdByCollegeId !== college.id) {
        return NextResponse.json({ error: "You can only decide budgets submitted under your college." }, { status: 403 });
      }
      const transition = nextBudgetStatus({ currentStatus: event.budgetApproval.status, decision });
      if (!transition.ok) {
        return NextResponse.json({ error: transition.error }, { status: 400 });
      }

      const nextApproval = {
        collegeId: college.id,
        status: transition.nextStatus,
        decidedByUid: session.uid,
        decidedByName: actorName,
        decidedAt: nowIso,
        ...(remarks ? { remarks } : {}),
      };
      await eventRef.update({ budgetApproval: nextApproval, updatedAt: new Date() });

      await notify(
        db,
        event.createdByCollegeId,
        event.createdByUid,
        "SPORTS_BUDGET_DECISION",
        `Event Budget ${transition.nextStatus}`,
        `${actorName} (Vice Principal) ${transition.nextStatus.toLowerCase()} budget for "${event.title}".`,
        "/special-faculty/sports"
      );

      return NextResponse.json({ budgetApproval: nextApproval });
    }

    // Participant participation decision (VP -> Class Teacher -> On-Duty)
    const partRef = loc.collection("sportsEventParticipants").doc(id);
    const partSnap = await partRef.get();
    if (!partSnap.exists) {
      return NextResponse.json({ error: "Participant request not found." }, { status: 404 });
    }
    const participant = { ...(partSnap.data() as SportsEventParticipant), id: partSnap.id };
    if (participant.collegeId !== college.id) {
      return NextResponse.json({ error: "This student belongs to another college." }, { status: 403 });
    }

    if (session.role === "VICE_PRINCIPAL") {
      const transition = nextParticipantStatus({
        currentStatus: participant.status,
        actor: "VP",
        decision,
      });
      if (!transition.ok) {
        return NextResponse.json({ error: transition.error }, { status: 400 });
      }

      // Resolve latest Class Teacher for the student's section before forwarding.
      let classTeacherUid = participant.classTeacherUid ?? "";
      let classTeacherName = participant.classTeacherName ?? "";
      if (participant.sectionId) {
        const secSnap = await db.collection("colleges").doc(college.id).collection("sections").doc(participant.sectionId).get();
        const sec = secSnap.data() as Section | undefined;
        if (sec?.facultyInchargeUid) {
          classTeacherUid = sec.facultyInchargeUid;
          classTeacherName = sec.facultyInchargeName ?? classTeacherName;
        }
      }

      const vpDecision = { status: decision, byUid: session.uid, byName: actorName, at: nowIso, ...(remarks ? { remarks } : {}) };
      await partRef.update({
        status: transition.nextStatus,
        vpDecision,
        ...(classTeacherUid ? { classTeacherId: classTeacherUid, classTeacherUid, classTeacherName } : {}),
        updatedAt: new Date(),
      });

      if (transition.nextStatus === "PENDING_CLASS_TEACHER" && classTeacherUid) {
        await notify(
          db,
          college.id,
          classTeacherUid,
          "SPORTS_CLASS_TEACHER_APPROVAL",
          "Sports On-Duty Approval Needed",
          `Vice Principal approved ${participant.studentName} (${participant.rollNumber}) for "${participant.eventTitle}" (${participant.fromDate} to ${participant.toDate}). Review to apply On-Duty.`,
          "/panel/sports-approvals"
        );
      }

      return NextResponse.json({ status: transition.nextStatus, vpDecision });
    }

    // Class Teacher step (PANEL_MEMBER or HOD acting as Class Incharge)
    const candidates = await getFacultyIdCandidates(db, college.id, session.uid);
    const candidateSet = new Set(candidates);
    let authorized =
      (!!participant.classTeacherUid && candidateSet.has(participant.classTeacherUid)) ||
      (!!participant.classTeacherId && candidateSet.has(participant.classTeacherId));

    if (!authorized) {
      const secSnap = await db
        .collection("colleges")
        .doc(college.id)
        .collection("sections")
        .where("facultyInchargeUid", "in", candidates.slice(0, 10))
        .get();
      authorized = secSnap.docs.some((d) => {
        if (participant.sectionId && d.id === participant.sectionId) return true;
        const s = d.data() as Section;
        return s.department === participant.department && s.year === participant.year && s.name === participant.sectionName;
      });
    }

    if (!authorized) {
      return NextResponse.json({ error: "Only this student's Class Teacher can decide this request." }, { status: 403 });
    }

    const transition = nextParticipantStatus({
      currentStatus: participant.status,
      actor: "CLASS_TEACHER",
      decision,
    });
    if (!transition.ok) {
      return NextResponse.json({ error: transition.error }, { status: 400 });
    }

    const ctDecision = { status: decision, byUid: session.uid, byName: actorName, at: nowIso, ...(remarks ? { remarks } : {}) };

    if (transition.nextStatus === "REJECTED") {
      await partRef.update({ status: "REJECTED", classTeacherDecision: ctDecision, updatedAt: new Date() });
      return NextResponse.json({ status: "REJECTED", classTeacherDecision: ctDecision, onDutyApplied: false });
    }

    const datesCheck = expandEventDates(participant.fromDate, participant.toDate);
    if (!datesCheck.ok) {
      return NextResponse.json({ error: datesCheck.error }, { status: 400 });
    }

    await db.runTransaction(async (tx) => {
      const freshSnap = await tx.get(partRef);
      if (!freshSnap.exists) throw new Error("NOT_FOUND");
      const fresh = freshSnap.data() as SportsEventParticipant;
      if (fresh.status !== "PENDING_CLASS_TEACHER") throw new Error("ALREADY_DECIDED");

      addOnDutyInTx(tx, db, college.id, {
        sourceId: `sports_event:${participant.eventId}`,
        dates: datesCheck.dates,
        studentIds: [participant.studentId],
        periods: "ALL",
      });

      tx.update(partRef, {
        status: "APPROVED",
        classTeacherDecision: ctDecision,
        onDutyApplied: true,
        updatedAt: new Date(),
      });
    });

    await applyOnDutyToExistingSessions(db, college.id, {
      dates: datesCheck.dates,
      periods: "ALL",
      students: [
        {
          department: participant.department,
          section: participant.sectionName,
          year: participant.year,
          studentIds: [participant.studentId],
        },
      ],
    });

    return NextResponse.json({ status: "APPROVED", classTeacherDecision: ctDecision, onDutyApplied: true });
  } catch (err) {
    if (err instanceof Error && err.message === "ALREADY_DECIDED") {
      return NextResponse.json({ error: "This request has already been processed." }, { status: 409 });
    }
    return failSportsApi(err, "college/sports/approvals/[id] POST");
  }
}

