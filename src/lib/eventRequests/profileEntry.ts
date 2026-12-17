import { FieldValue, type Firestore } from "firebase-admin/firestore";
import type { TrainingEntry } from "@/types";
import { migrateAcademicProfile, migrateTrainingEntries } from "@/lib/faculty/fieldRenames";
import { syncTrainingEntryCoConductors } from "@/lib/faculty/syncTrainingEntryCoConductors";
import { eventDays } from "./report";
import { hidesBeneficiaries, roleOf, usesWeeks } from "./role";
import type { EventRequest } from "./types";

// A closed event request becomes an entry in the faculty member's profile (Professional Development &
// Certifications: FDPs, Workshops, NPTEL/MOOCs, Certifications), so they never enter it twice. The entry's id is
// derived from the request id, so writing it again (a retry, or a re-run) replaces it instead of adding a second one.

export { roleOf };
export const entryIdOf = (requestId: string) => `event-request-${requestId}`;

/** The profile entry for a request, or null for an older request that carries no profile details. */
export function buildTrainingEntry(req: EventRequest, ownerFacultyId?: string): TrainingEntry | null {
  const p = req.payload;
  const t = p.training;
  if (!t) return null;
  const role = roleOf(req);
  const hideBeneficiaries = hidesBeneficiaries(role, t.type);
  const conducted = role === "CONDUCTED";

  const entry: TrainingEntry = {
    id: entryIdOf(req.id),
    type: t.type,
    ...(t.type === "OTHER" ? { pleaseSpecifyType: t.pleaseSpecifyType } : {}),
    ...(role ? { participatedOrConducted: role } : {}),
    titleOfTheProgram: p.title,
    nameOfTheFacultyCoordinator: conducted ? p.facultyName : "",
    ...(usesWeeks(t.type)
      ? { numberOfWeeks: t.numberOfWeeks }
      : { fromDate: p.startDate, toDate: p.endDate, duration: eventDays(p.startDate, p.endDate) }),
    ...(t.type === "CERTIFICATION" ? { certificationType: t.certificationType } : {}),
    ...(p.eventScope ? { nationalInternational: p.eventScope } : {}),
    place: p.venue,
    modeOfTheProgram: t.modeOfTheProgram,
    ...(hideBeneficiaries ? {} : {
      beneficiaries: t.beneficiaries,
      totalCount: t.totalCount,
      ...(t.beneficiaries === "STUDENTS" ? { beneficiaryDepartments: t.beneficiaryDepartments } : {}),
      ...(t.beneficiaries === "FACULTY" ? { internalCount: t.internalCount, externalCount: t.externalCount } : {}),
      numberOfResourcePersons: t.numberOfResourcePersons,
      resourcePersonsDetails: t.resourcePersonsDetails,
    }),
    ...(conducted ? { coConductingFaculty: (t.coConductingFaculty ?? []).filter((c) => c.facultyId !== ownerFacultyId).map((c, i) => ({ ...c, order: i + 2 })) } : {}),
    ...(role === "PARTICIPATED" ? { remark: t.remark } : {}),
    ...(p.closure?.certificateUrl ? { certificateUrl: p.closure.certificateUrl } : {}),
    ...(p.brochureUrl ? { brochureUrl: p.brochureUrl } : {}),
    ...(t.otherDetails ? { otherDetails: t.otherDetails } : {}),
  };
  // Firestore rejects `undefined`.
  return JSON.parse(JSON.stringify(entry)) as TrainingEntry;
}

/**
 * Adds (or replaces) the request's entry in the requester's faculty record. Called when the faculty member closes the event
 * (its certificate comes from the closure), never on approval. A request from a login with no faculty
 * record (e.g. an HOD never provisioned through the Faculty Register) has no profile to write to and is skipped.
 */
export async function addEventToProfile(db: Firestore, collegeId: string, req: EventRequest): Promise<"ADDED" | "SKIPPED"> {
  if (req.payload.addToProfile === false || !req.payload.training || req.payload.closure?.status !== "VERIFIED") return "SKIPPED";
  const faculty = db.collection("colleges").doc(collegeId).collection("facultyMembers");
  const found = await faculty.where("userUid", "==", req.requesterUid).limit(1).get();
  if (found.empty) return "SKIPPED";
  const ref = found.docs[0].ref;
  const facultyId = ref.id;
  const entry = buildTrainingEntry(req, facultyId);
  if (!entry) return "SKIPPED";

  let previous: TrainingEntry[] = [];
  let next: TrainingEntry[] = [];
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const profile = migrateAcademicProfile((snap.data() as { academicProfile?: unknown } | undefined)?.academicProfile) as
      | { fdpsWorkshopsMoocsCertifications?: TrainingEntry[] } | undefined;
    previous = migrateTrainingEntries(profile?.fdpsWorkshopsMoocsCertifications ?? []) as TrainingEntry[];
    next = [...previous.filter((e) => e.id !== entry.id), entry];
    tx.update(ref, {
      "academicProfile.fdpsWorkshopsMoocsCertifications": next,
      // A doc must never hold both the new list and its legacy twin.
      "academicProfile.trainingEntries": FieldValue.delete(),
      updatedAt: new Date(),
    });
  });

  // Co-conducting faculty get their own read-only copy, exactly as when the entry is saved from the profile page.
  if ((entry.coConductingFaculty?.length ?? 0) > 0) {
    try {
      await syncTrainingEntryCoConductors(db, collegeId, facultyId, req.payload.facultyName, previous, next);
    } catch (err) {
      console.error("[event-requests] co-conductor sync failed:", err);
    }
  }
  return "ADDED";
}
