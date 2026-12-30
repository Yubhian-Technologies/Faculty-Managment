// The hiring pipeline's account step for a SUPPORTING_STAFF post: a supportingStaff record and a staff login
// (role COLLEGE_STAFF, sign-in by Mobile No) - never a facultyMembers record. The faculty counterpart is
// facultyProvisioning.ts; provisionHireFromOffer picks between them by the post's category.
import type { Firestore } from "firebase-admin/firestore";
import { withAuthUser } from "@/lib/firebase/withAuthUser";
import { generatePassword, linkFacultyToExistingAccount, provisionFacultyFromOffer, type LinkExistingAccountResult, type ProvisionResult } from "@/lib/firestore/facultyProvisioning";
import { fetchActiveDesignationNames, matchDesignation } from "@/lib/designations/validate";
import { designationLabel } from "@/lib/designations/config";
import { normalizeHighestQualification } from "@/lib/faculty/highestQualification";
import { isValidStaffMobile, normalizeStaffMobile } from "@/lib/supportingStaff/staffLoginIdentity";
import { releaseStaffMobile, reserveStaffMobile } from "@/lib/supportingStaff/staffMobile";
import type { EmployeeCategory, PositionCategory, SupportingStaffCategory } from "@/types";

type ProfileFields = { employeeCategory?: EmployeeCategory | string; highestQualification?: string; specialization?: string };
type Credentials = { collegeEmail: string; password: string };

/** The category of the post an offer was made for (stored on newer offers, else read from its interview batch). */
export async function positionCategoryOfOffer(
  db: Firestore, collegeId: string, offer: { positionCategory?: string; batchId?: string },
): Promise<PositionCategory> {
  if (offer.positionCategory) return offer.positionCategory as PositionCategory;
  if (!offer.batchId) return "TEACHING";
  const batch = await db.collection("colleges").doc(collegeId).collection("hiringBatches").doc(offer.batchId).get();
  return ((batch.data() as { positionCategory?: PositionCategory } | undefined)?.positionCategory) ?? "TEACHING";
}

type StaffResult =
  | ProvisionResult
  | { status: "invalid_mobile" };

async function loadOffer(db: Firestore, collegeId: string, offerId: string) {
  const college = db.collection("colleges").doc(collegeId);
  const letterSnap = await college.collection("offerLetters").doc(offerId).get();
  const letter = letterSnap.data() as {
    candidateId?: string; candidateName?: string; designation?: string; department?: string; batchId?: string;
    positionCategory?: string; joiningDate?: { toDate?: () => Date } | string; status?: string;
  } | undefined;
  if (!letter?.candidateId) return null;
  const candSnap = await college.collection("candidates").doc(letter.candidateId).get();
  if (!candSnap.exists) return null;
  const candidate = candSnap.data() as { name?: string; email?: string; phone?: string; bioData?: { gender?: string; dateOfBirth?: string } };
  return { college, letter, candidate };
}

/** The supportingStaff document for a hire. Technical titles (per the college's catalog) go to the department. */
async function staffRecord(
  db: Firestore, collegeId: string, offerId: string,
  { letter, candidate }: NonNullable<Awaited<ReturnType<typeof loadOffer>>>,
  { uid, collegeEmail, mobileNo, profile }: { uid: string; collegeEmail: string; mobileNo: string; profile?: ProfileFields },
) {
  const technical = await fetchActiveDesignationNames(db, collegeId, "TECHNICAL");
  const match = matchDesignation(letter.designation ?? "", technical, "TECHNICAL");
  const staffCategory: SupportingStaffCategory = "name" in match ? "TECHNICAL" : "NON_TECHNICAL";
  const joining = typeof letter.joiningDate === "object" ? letter.joiningDate.toDate?.() : letter.joiningDate ? new Date(letter.joiningDate) : undefined;
  const now = new Date();
  return {
    collegeId,
    candidateId: letter.candidateId,
    offerId,
    ...(letter.department ? { department: letter.department } : {}),
    employeeId: "", // optional for staff; the College Office / HOD sets it
    legalName: candidate.name ?? letter.candidateName ?? "",
    collegeEmail,
    ...(candidate.email ? { email: candidate.email } : {}),
    mobileNo,
    staffCategory,
    staffGroup: staffCategory === "TECHNICAL" ? "DEPT" : "COLLEGE",
    employeeCategory: profile?.employeeCategory === "VOUCHER" ? "VOUCHER" : "REGULAR",
    designation: "name" in match ? match.name : letter.designation ?? "",
    highestQualification: normalizeHighestQualification(profile?.highestQualification),
    ...(candidate.bioData?.gender ? { gender: candidate.bioData.gender } : {}),
    ...(candidate.bioData?.dateOfBirth ? { dateOfBirth: new Date(candidate.bioData.dateOfBirth) } : {}),
    totalYearsOfExperience: 0,
    joiningDate: joining ?? now,
    status: "ACTIVE",
    userUid: uid,
    createdAt: now,
    updatedAt: now,
  };
}

const existingStaff = (db: Firestore, collegeId: string, candidateId: string) =>
  db.collection("colleges").doc(collegeId).collection("supportingStaff").where("candidateId", "==", candidateId).limit(1).get();

export async function provisionStaffFromOffer(
  db: Firestore, collegeId: string, offerId: string, credentials: Credentials, profile?: ProfileFields,
): Promise<StaffResult> {
  const offer = await loadOffer(db, collegeId, offerId);
  if (!offer) return { status: "not_found" };
  const { college, letter, candidate } = offer;

  const already = await existingStaff(db, collegeId, letter.candidateId!);
  if (!already.empty) return { status: "already_exists", facultyId: already.docs[0].id };

  const collegeEmail = credentials.collegeEmail || candidate.email || "";
  if (!collegeEmail) return { status: "no_email" };
  const mobileNo = normalizeStaffMobile(candidate.phone);
  if (!isValidStaffMobile(mobileNo)) return { status: "invalid_mobile" };

  const name = candidate.name ?? letter.candidateName ?? "";
  const password = credentials.password || generatePassword();
  const staffRef = college.collection("supportingStaff").doc();
  // Claimed before the login exists, so a number clash never leaves an Auth user behind.
  await reserveStaffMobile(db, collegeId, mobileNo, staffRef.id);
  try {
    await withAuthUser({ email: collegeEmail, password, displayName: name, db }, async (uid) => {
      const record = await staffRecord(db, collegeId, offerId, offer, { uid, collegeEmail, mobileNo, profile });
      const batch = db.batch();
      batch.set(college.collection("users").doc(uid), {
        uid, collegeId, name, email: collegeEmail, role: "COLLEGE_STAFF",
        designation: designationLabel(record.designation),
        ...(record.department ? { department: record.department } : {}),
        isActive: true, createdAt: record.createdAt, updatedAt: record.updatedAt,
      }, { merge: true });
      batch.set(staffRef, record);
      batch.set(db.collection("systemUsers").doc(uid), { uid, role: "COLLEGE_STAFF", collegeId, email: collegeEmail, name }, { merge: true });
      await batch.commit();
    });
  } catch (err) {
    await releaseStaffMobile(db, collegeId, mobileNo, staffRef.id);
    if (err && typeof err === "object" && "code" in err && err.code === "auth/email-already-exists") return { status: "email_taken" };
    throw err;
  }
  return { status: "created", facultyId: staffRef.id, employeeId: "", generatedPassword: password };
}

/** Attaches a staff record to a login the person already has; its role and access are left as they are. */
async function linkStaffToExistingAccount(
  db: Firestore, collegeId: string, offerId: string, existingUid: string, profile?: ProfileFields,
): Promise<LinkExistingAccountResult | { status: "invalid_mobile" }> {
  const offer = await loadOffer(db, collegeId, offerId);
  if (!offer) return { status: "not_found" };
  const { college, letter, candidate } = offer;
  const already = await existingStaff(db, collegeId, letter.candidateId!);
  if (!already.empty) return { status: "already_exists", facultyId: already.docs[0].id };

  const user = await college.collection("users").doc(existingUid).get();
  if (!user.exists) return { status: "existing_user_not_found" };
  const mobileNo = normalizeStaffMobile(candidate.phone);
  if (!isValidStaffMobile(mobileNo)) return { status: "invalid_mobile" };

  const collegeEmail = (user.data() as { email?: string }).email ?? candidate.email ?? "";
  const staffRef = college.collection("supportingStaff").doc();
  await reserveStaffMobile(db, collegeId, mobileNo, staffRef.id);
  try {
    const record = await staffRecord(db, collegeId, offerId, offer, { uid: existingUid, collegeEmail, mobileNo, profile });
    await staffRef.set({ ...record, linkedExistingAccount: true });
  } catch (err) {
    await releaseStaffMobile(db, collegeId, mobileNo, staffRef.id);
    throw err;
  }
  return { status: "linked", facultyId: staffRef.id, employeeId: "", assignedEmail: collegeEmail };
}

// ─── The one entry point for the account step ────────────────────────────────

export async function provisionHireFromOffer(
  db: Firestore, collegeId: string, offerId: string, category: PositionCategory, credentials: Credentials, profile?: ProfileFields,
): Promise<StaffResult> {
  return category === "SUPPORTING_STAFF"
    ? provisionStaffFromOffer(db, collegeId, offerId, credentials, profile)
    : provisionFacultyFromOffer(db, collegeId, offerId, credentials, profile as Parameters<typeof provisionFacultyFromOffer>[4]);
}

export async function linkHireToExistingAccount(
  db: Firestore, collegeId: string, offerId: string, category: PositionCategory, existingUid: string, profile?: ProfileFields,
) {
  return category === "SUPPORTING_STAFF"
    ? linkStaffToExistingAccount(db, collegeId, offerId, existingUid, profile)
    : linkFacultyToExistingAccount(db, collegeId, offerId, existingUid);
}
