export const dynamic = "force-dynamic";

import { expireFacultySlots } from "@/lib/timetable/facultySlots";
import { standardizeNameFields } from "@/lib/names/personName";
import { expireDisplayNames } from "@/lib/faculty/displayNameDirectory";
import { resolveDisplayName } from "@/lib/faculty/displayName";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { buildPersonalDetailsUpdate, type PersonalDetailsInput } from "@/lib/firestore/personalDetails";
import { syncTrainingEntryCoConductors } from "@/lib/faculty/syncTrainingEntryCoConductors";
import { normalizeAcademicProfile } from "@/lib/faculty/academicProfileCompat";
import { PROMOTION_HISTORY_KEY } from "@/lib/faculty/promotionHistory";
import { degreeTypeError } from "@/lib/faculty/degreeType";
import {
  academicProfileFirestoreUpdates, applyAcademicProfileChanges, normalizeAcademicProfileChanges, parseAcademicProfileChanges,
  touchesTrainingEntries, withoutAcademicProfileKeys, type AcademicProfileChanges,
} from "@/lib/faculty/academicProfileChanges";
import { experienceBreakdown, allPreviousExperienceEntries } from "@/lib/faculty/experienceCalc";
import { migrateFacultyDoc, migrateUserDoc } from "@/lib/faculty/fieldRenames";
import { withLegacyFacultyKeysDeleted } from "@/lib/faculty/legacyKeyDeletes";
import { mobileNoFromBody } from "@/lib/faculty/mobileNo";
import { FieldValue } from "firebase-admin/firestore";
import { normalizeHighestQualification } from "@/lib/faculty/highestQualification";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { resolveHonorific, fetchActiveHonorificNames } from "@/lib/honorifics/validate";
import { honorificForPhd } from "@/lib/faculty/phdHonorific";
import { facultySingleSourceOn } from "@/lib/faculty/singleSourceSwitch";
import { resolvePreviousTeachingUpdate } from "@/lib/faculty/previousTeaching";
import type { TrainingEntry } from "@/types";
import { markEndedAssignments } from "@/lib/teaching/assignmentSemester";

const PROMOTION_KEYS = [PROMOTION_HISTORY_KEY]; // College Office-owned - see PATCH .../promotion-salary
const FINANCIAL_ACADEMIC_KEYS = ["monthlySalary", "grossAnnualCTC", "incrementsAwarded", "fundingConsultancyRevenueGeneration"];
// Researcher IDs go through R&D verification (POST /api/college/research-profile)
// instead - stripped here so a direct PATCH can't set them unverified.
const RESEARCH_PROFILE_KEYS = ["orcidId", "scopusAuthorId", "researcherId", "googleScholarId", "irinsProfile"];

// A Faculty (PANEL_MEMBER) login is only useful together with its facultyMembers
// record. When that link is missing (the record was never created, or was created
// without this login) there is NO other place their faculty details live, so say
// so plainly instead of showing a hollow profile or failing silently.
const UNLINKED_MESSAGE = "Your login is not linked to a faculty record yet, so there are no faculty details to show or edit. Contact your HOD or HR to link it.";

// Self-service lookup for "My Profile" pages. Two different data shapes can hold
// "this person's own details" depending on how their account was provisioned:
//  - PANEL_MEMBER (hired through the Faculty Register) gets a THIN login doc at
//    colleges/{id}/users/{uid} plus a separate, richer FacultyMember record
//    (colleges/{id}/facultyMembers/{facultyId}) linked back via userUid.
//  - HOD/PRINCIPAL/VICE_PRINCIPAL (provisioned via POST /api/college/users) have
//    no separate FacultyMember record at all - their academicProfile and personal
//    details live directly ON their own colleges/{id}/users/{uid} doc.
// So: try the FacultyMember link first, and only fall back to the caller's own
// user doc if that comes up empty - that fallback is what makes HOD/Principal
// "My Profile" show anything beyond name/email/role.
export async function GET() {
  try {
    const session = await requireCollegeMember(
      "PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL",
      "COLLEGE_OFFICE", "COLLEGE_STAFF", "ACADEMICS", "IQAC_COORDINATOR",
      "T_AND_P", "R_AND_D", "PLACEMENT_DEPT", "LIBRARY", "HOSTEL", "PD", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "COLLEGE_ACCOUNTS"
    );

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    const facultySnap = await collegeRef
      .collection("facultyMembers")
      .where("userUid", "==", session.uid)
      .limit(1)
      .get();

    if (!facultySnap.empty) {
      const facultyDoc = facultySnap.docs[0];
      const assignmentsSnap = await collegeRef
        .collection("teachingAssignments")
        .where("facultyId", "==", facultyDoc.id)
        .get();

      // Additive, switched-on colleges only: `editViaFacultyRecord` tells the shared My Profile edit page it may
      // save through PATCH /api/college/faculty/me (needs the Faculty role this caller already holds) instead of
      // the login-side users/me, so the edit lands on the record being shown. Absent everywhere else.
      const editViaFacultyRecord = (session.roles ?? []).includes("PANEL_MEMBER") && (await facultySingleSourceOn(db, session.collegeId));
      return NextResponse.json({
        faculty: { id: facultyDoc.id, ...migrateFacultyDoc(facultyDoc.data()) },
        // Additive: this person's details come from a real facultyMembers record (the shared My Profile pages use it to
        // enable the self-editable Previous Teaching Assignments).
        facultyRecord: true,
        // Additive: `semesterEnded` on a finished semester's assignment (Teaching Load lists it under Previous).
        teachingAssignments: await markEndedAssignments(db, session.collegeId, assignmentsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as { id: string; isPast?: boolean })),
        ...(editViaFacultyRecord ? { editViaFacultyRecord: true } : {}),
      });
    }

    // Faculty logins have no fallback profile: never present the thin login doc as if it
    // were their faculty record. (HOD/Principal/etc. legitimately live on their users doc.)
    if (session.role === "PANEL_MEMBER") {
      return NextResponse.json({ faculty: null, teachingAssignments: [], linkStatus: "UNLINKED", message: UNLINKED_MESSAGE });
    }

    const userSnap = await collegeRef.collection("users").doc(session.uid).get();
    if (!userSnap.exists) {
      return NextResponse.json({ faculty: null, teachingAssignments: [] });
    }

    return NextResponse.json({
      faculty: { id: userSnap.id, ...migrateUserDoc(userSnap.data() ?? {}) },
      teachingAssignments: [],
    });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/faculty/me GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

// Self-service PATCH for PANEL_MEMBER - updates the facultyMembers doc (and syncs
// basic fields back to the thin users/{uid} doc so name/photo stay consistent).
// Employment fields (designation, department, joiningDate, employmentType, status,
// employeeId, collegeEmail) are never overwritten here - those belong to HR/admin.
export async function PATCH(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER");

    const body = (await readJsonBody(request)) as Partial<{
      email: string;
      mobileNo: string;
      phone: string; // legacy alias of mobileNo, accepted for one release (see mobileNoFromBody)
      // Identity & Employment fields a Faculty member may edit about
      // themselves - deliberately excludes employeeId, collegeEmail,
      // designation, department, joiningDate and employeeCategory, which stay
      // HR/HOD-controlled (see PATCH /api/college/faculty/[id], HOD/Principal/VP
      // only). aicteFacultyId is self-editable - this route only ever writes
      // the caller's own linked record (looked up by userUid below).
      apaarFacultyId: string;
      aicteFacultyId: string;
      honorific: string;
      highestQualification: string;
      specialization: string;
      additionalPhoneNumbers: { label?: string; number: string }[];
      academicProfile: Record<string, unknown>;
      // Section-scoped alternative to academicProfile ({ set, remove }); never combined with it.
      academicProfileChanges: unknown;
      // Previous Teaching Assignments - the one part of Teaching Load a faculty member enters themselves (the
      // current assignments stay HOD/Principal-assigned). See lib/faculty/previousTeaching.ts.
      previousTeachingAssignments: unknown;
      previousTeachingAssignmentsLoadedIds: unknown;
      profilePhotoUrl: string;
      // "Display Name" tab: surname short form (max 2, capitals) + name (capitals), both required together.
      displaySurname: unknown;
      displayName: unknown;
    }> & PersonalDetailsInput;

    if (
      body.profilePhotoUrl !== undefined &&
      body.profilePhotoUrl !== "" &&
      !body.profilePhotoUrl.startsWith("https://firebasestorage.googleapis.com/")
    ) {
      return NextResponse.json({ error: "The photo link is not valid. Upload the photo again." }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    const facultySnap = await collegeRef
      .collection("facultyMembers")
      .where("userUid", "==", session.uid)
      .limit(1)
      .get();

    if (facultySnap.empty) {
      return NextResponse.json({ error: UNLINKED_MESSAGE, code: "FACULTY_RECORD_NOT_LINKED" }, { status: 404 });
    }

    const facultyDoc = facultySnap.docs[0];
    const now = new Date();

    standardizeNameFields(body); // Name-case standard
    const facultyUpdates: Record<string, unknown> = { updatedAt: now, ...buildPersonalDetailsUpdate(body) };
    // Name (as per PAN) (nameAsPerPan) is optional and is written by
    // buildPersonalDetailsUpdate above like nameAsPerAadhar - an explicit empty
    // string clears it (it checks `!== undefined`, not truthiness).
    if (body.email?.trim()) facultyUpdates.email = body.email.trim();
    if (mobileNoFromBody(body) !== undefined) facultyUpdates.mobileNo = mobileNoFromBody(body);
    if (body.apaarFacultyId !== undefined) facultyUpdates.apaarFacultyId = body.apaarFacultyId;
    // Optional and clearable; a non-blank value must be in this college's own
    // Honorific Catalog, same rule as the HOD/Principal-side PATCH.
    if (body.honorific !== undefined) {
      const rawHonorific = body.honorific.trim();
      if (!rawHonorific) {
        facultyUpdates.honorific = "";
      } else {
        const honorificResult = await resolveHonorific(db, session.collegeId, rawHonorific);
        if ("error" in honorificResult) {
          return NextResponse.json({ error: honorificResult.error }, { status: 400 });
        }
        facultyUpdates.honorific = honorificResult.name;
      }
    }
    if (body.displaySurname !== undefined || body.displayName !== undefined) {
      const resolved = resolveDisplayName(body);
      if (!resolved.ok) return NextResponse.json({ error: resolved.error }, { status: 400 });
      facultyUpdates.displaySurname = resolved.displaySurname;
      facultyUpdates.displayName = resolved.displayName;
    }
    if (body.aicteFacultyId !== undefined) facultyUpdates.aicteFacultyId = body.aicteFacultyId.trim();
    if (body.highestQualification?.trim()) facultyUpdates.highestQualification = normalizeHighestQualification(body.highestQualification);
    // Ph.D -> "Dr." (lib/faculty/phdHonorific.ts): only when this save sets the Highest Qualification, sends no honorific of its
    // own, and none is stored yet. The display-name cascade below then carries it like any honorific.
    if (body.honorific === undefined && typeof facultyUpdates.highestQualification === "string") {
      const dr = honorificForPhd(
        { isPhd: facultyUpdates.highestQualification === "Ph.D", honorific: (facultyDoc.data() as { honorific?: string }).honorific },
        await fetchActiveHonorificNames(db, session.collegeId),
      );
      if (dr) facultyUpdates.honorific = dr;
    }
    if (body.specialization !== undefined) facultyUpdates.specialization = body.specialization;
    if (body.additionalPhoneNumbers !== undefined) {
      facultyUpdates.additionalPhoneNumbers = body.additionalPhoneNumbers.filter((p) => p.number?.trim());
    }
    if (body.profilePhotoUrl !== undefined) facultyUpdates.profilePhotoUrl = body.profilePhotoUrl;
    const previousTeaching = resolvePreviousTeachingUpdate(body, facultyDoc.data() as { previousTeachingAssignments?: unknown }, () => crypto.randomUUID());
    if (previousTeaching.kind === "error") return NextResponse.json({ error: previousTeaching.error }, { status: 400 });
    if (previousTeaching.kind === "set") facultyUpdates.previousTeachingAssignments = previousTeaching.value;
    // Same two write modes as PATCH /api/college/faculty/[id]: section-scoped
    // `academicProfileChanges` (dot-paths, every other stored key untouched) or the
    // whole `academicProfile`. The College-Office/R&D-owned keys are never accepted here.
    let academicChanges: AcademicProfileChanges | undefined;
    const storedProfile = (facultyDoc.data() as { academicProfile?: unknown }).academicProfile;
    if (body.academicProfileChanges !== undefined) {
      if (body.academicProfile !== undefined) {
        return NextResponse.json({ error: "Send either academicProfile or academicProfileChanges, not both" }, { status: 400 });
      }
      const parsed = parseAcademicProfileChanges(body.academicProfileChanges);
      if (!parsed) return NextResponse.json({ error: "Invalid academicProfileChanges" }, { status: 400 });
      const degreeErr = degreeTypeError(parsed.set);
      if (degreeErr) return NextResponse.json({ error: degreeErr }, { status: 400 });
      academicChanges = withoutAcademicProfileKeys(normalizeAcademicProfileChanges(parsed), [...FINANCIAL_ACADEMIC_KEYS, ...RESEARCH_PROFILE_KEYS, ...PROMOTION_KEYS]);
      Object.assign(facultyUpdates, academicProfileFirestoreUpdates(storedProfile, academicChanges, FieldValue.delete()));
    } else if (body.academicProfile !== undefined) {
      const degreeErr = degreeTypeError(body.academicProfile);
      if (degreeErr) return NextResponse.json({ error: degreeErr }, { status: 400 });
      const ap = { ...normalizeAcademicProfile(body.academicProfile) };
      for (const k of FINANCIAL_ACADEMIC_KEYS) delete ap[k];
      for (const k of RESEARCH_PROFILE_KEYS) delete ap[k];
      // Whole-profile replace must not carry (or drop) Promotion History: keep whatever is stored.
      delete ap[PROMOTION_HISTORY_KEY];
      const storedPromotion = (normalizeAcademicProfile(storedProfile ?? {}) as Record<string, unknown>)[PROMOTION_HISTORY_KEY];
      if (storedPromotion !== undefined) ap[PROMOTION_HISTORY_KEY] = storedPromotion;
      facultyUpdates.academicProfile = ap;
    }

    // Total Years of Experience is derived from Date of Joining + the Academic/Industry/
    // Research Experience entries - recompute it whenever the profile is written, exactly
    // as PATCH /api/college/faculty/[id] does, so a self-edit of Experience cannot leave it stale.
    if (academicChanges || body.academicProfile !== undefined) {
      const effectiveProfile = academicChanges
        ? applyAcademicProfileChanges(storedProfile, academicChanges)
        : facultyUpdates.academicProfile;
      facultyUpdates.totalYearsOfExperience = experienceBreakdown(
        allPreviousExperienceEntries(effectiveProfile as Parameters<typeof allPreviousExperienceEntries>[0]),
        (facultyDoc.data() as { joiningDate?: FirebaseFirestore.Timestamp }).joiningDate
      ).total;
    }

    const previousFacultyData = facultyDoc.data() as { legalName?: string; honorific?: string; academicProfile?: { fdpsWorkshopsMoocsCertifications?: TrainingEntry[] } };

    // The display name is legalName, honorific-prefixed (facultyDisplayName()).
    // Recomputed from the post-update legalName and honorific so an honorific-only
    // change still reaches the login/seat copies, same as the HOD-side PATCH.
    const newHonorific = facultyUpdates.honorific !== undefined ? (facultyUpdates.honorific as string) : previousFacultyData.honorific;
    const newDisplayName = facultyDisplayName({
      legalName: body.legalName !== undefined ? body.legalName : previousFacultyData.legalName,
      honorific: newHonorific,
    });
    const oldDisplayName = facultyDisplayName(previousFacultyData);
    const displayNameChanged = newDisplayName !== oldDisplayName;

    // Drop the old-named twin of any key written above on a not-yet-migrated doc.
    await facultyDoc.ref.update(withLegacyFacultyKeysDeleted(facultyUpdates, FieldValue.delete()));
    // The record is saved: a display name may have changed, so the cached list of display names is out of date.
    expireDisplayNames(session.collegeId);

    // A faculty's display name is copied into teachingAssignments/timetableSlots/
    // Section at assignment/incharge-set time and never re-read afterward - a
    // self-service rename here must cascade into every one of those copies too,
    // same as the HOD/Principal-side PATCH /api/college/faculty/[id] does.
    if (displayNameChanged) {
      try {
        const collegeRef = db.collection("colleges").doc(session.collegeId);

        const [assignmentsSnap, slotsSnap] = await Promise.all([
          collegeRef.collection("teachingAssignments").where("facultyId", "==", facultyDoc.id).get(),
          collegeRef.collection("timetableSlots").where("facultyId", "==", facultyDoc.id).get(),
        ]);
        for (const [snapshot, field] of [[assignmentsSnap, "facultyName"], [slotsSnap, "facultyName"]] as const) {
          for (let i = 0; i < snapshot.docs.length; i += 400) {
            const chunk = snapshot.docs.slice(i, i + 400);
            const chunkBatch = db.batch();
            for (const doc of chunk) chunkBatch.update(doc.ref, { [field]: newDisplayName, updatedAt: now });
            await chunkBatch.commit();
          }
        }
        if (slotsSnap.size > 0) expireFacultySlots(session.collegeId); // the name on the person's shared timetable list

        // Section.facultyInchargeUid holds either this faculty's linked login
        // uid or, on some older records, the FacultyMember doc id itself - see
        // PATCH /api/college/faculty/[id]'s own doc-comment on this.
        const inchargeCandidates = session.uid !== facultyDoc.id ? [session.uid, facultyDoc.id] : [facultyDoc.id];
        const sectionsSnap = await collegeRef.collection("sections").where("facultyInchargeUid", "in", inchargeCandidates).get();
        for (let i = 0; i < sectionsSnap.docs.length; i += 400) {
          const chunk = sectionsSnap.docs.slice(i, i + 400);
          const chunkBatch = db.batch();
          for (const doc of chunk) chunkBatch.update(doc.ref, { facultyInchargeName: newDisplayName, updatedAt: now });
          await chunkBatch.commit();
        }
      } catch (cascadeErr) {
        console.error("[college/faculty/me PATCH] facultyName cascade failed:", cascadeErr);
      }
    }

    if (body.academicProfile !== undefined || (academicChanges && touchesTrainingEntries(academicChanges))) {
      try {
        const ownerName = facultyDisplayName(previousFacultyData);
        const nextEntries = academicChanges
          ? (applyAcademicProfileChanges(storedProfile, academicChanges) as { fdpsWorkshopsMoocsCertifications?: TrainingEntry[] }).fdpsWorkshopsMoocsCertifications
          : (facultyUpdates.academicProfile as { fdpsWorkshopsMoocsCertifications?: TrainingEntry[] } | undefined)?.fdpsWorkshopsMoocsCertifications;
        await syncTrainingEntryCoConductors(
          db, session.collegeId, facultyDoc.id, ownerName,
          normalizeAcademicProfile(previousFacultyData.academicProfile)?.fdpsWorkshopsMoocsCertifications, nextEntries
        );
      } catch (syncErr) {
        console.error("[college/faculty/me PATCH] co-conductor sync failed:", syncErr);
      }
    }

    // Keep the thin users/{uid} doc in sync so auth store reflects latest name/photo -
    // `name` follows the record's display name (legalName, newDisplayName above) and only
    // changes when displayNameChanged - so editing something else (including the PAN
    // name) doesn't touch it. `body.email` here is the faculty's PERSONAL contact
    // email (see the request body's own doc-comment above and the Edit form's
    // "Personal Email" label) - it must never be written to users/{uid}.email,
    // which is the login's own college-email identity that Sidebar/MobileDrawer
    // display straight off the auth store (see useAuth.ts). That was a real bug:
    // saving a Personal Email here silently overwrote the sidebar's login-email
    // display with it.
    const userUpdates: Record<string, unknown> = { updatedAt: now };
    if (displayNameChanged) userUpdates.name = newDisplayName;
    // The login's own contact field (users.phone) is a different entity and keeps its name.
    if (mobileNoFromBody(body) !== undefined) userUpdates.phone = mobileNoFromBody(body);
    if (body.profilePhotoUrl !== undefined) userUpdates.profilePhotoUrl = body.profilePhotoUrl;
    await collegeRef.collection("users").doc(session.uid).update(userUpdates);

    if (displayNameChanged || body.profilePhotoUrl !== undefined) {
      await db.collection("systemUsers").doc(session.uid).set(
        {
          ...(displayNameChanged ? { name: newDisplayName } : {}),
          ...(body.profilePhotoUrl !== undefined ? { profilePhotoUrl: body.profilePhotoUrl } : {}),
        },
        { merge: true }
      );
    }

    await collegeRef.collection("auditLogs").add({
      collegeId: session.collegeId,
      action: "FACULTY_UPDATED",
      performedBy: session.uid,
      performedByName: newDisplayName || oldDisplayName || "Unknown",
      targetId: facultyDoc.id,
      details: { self: true },
      timestamp: now,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/faculty/me PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
