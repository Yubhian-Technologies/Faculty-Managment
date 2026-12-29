export const dynamic = "force-dynamic";

import { firebaseAuthErrorResponse } from "@/lib/http/firebaseErrors";
import { formatNameWithTitle } from "@/lib/names/personName";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { createFirebaseUser } from "@/lib/firebase/authRest";
import { loadTakenEmployeeIds } from "@/lib/firestore/employeeIds";
import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import { splitDegreeAndBranch } from "@/lib/faculty/legacyProfileFallbacks";
import { experienceBreakdown } from "@/lib/faculty/experienceCalc";
import { getHodDepartmentScope, facultyManageableDepartmentNames } from "@/lib/departments/scope";
import { allOfficeUnits } from "@/lib/attendance/officeUnits";
import { loadOfficeUnits } from "@/lib/attendance/officeUnitsServer";
import { hasSupportingStaffSplit } from "@/lib/designations/config";
import { fetchActiveDesignationNames, fetchDesignationCategories, matchDesignation } from "@/lib/designations/validate";
import { categoryMismatchError } from "@/lib/designations/categoryMap";
import { NON_TECHNICAL_STAFF_DESIGNATION_LABELS } from "@/types";
import {
  matchOption, normalizeDigits, isScientificNotation,
  GENDER_OPTIONS,
} from "@/lib/import/fieldConstraints";
import { PHONE_REGEX, EMAIL_REGEX, PAN_REGEX, AADHAR_REGEX } from "@/lib/validations";
import { matchStaffEmployeeCategory } from "@/lib/supportingStaff/employeeCategory";
import { matchStaffCategory, matchStaffGroup } from "@/lib/supportingStaff/staffGroup";
import { canRoleCreateSupportingStaff, defaultStaffGroup } from "@/lib/supportingStaff/roleCategory";
import { isStaffMobileTaken, releaseStaffMobile, reserveStaffMobile } from "@/lib/supportingStaff/staffMobile";
import { normalizeStaffMobile, staffLoginEmailFor } from "@/lib/supportingStaff/staffLoginIdentity";
import type {
  SupportingStaffCategory, SupportingStaffDesignation, FacultyStatus, CollegeType,
  SupportingStaffProfileFields, StaffQualification, TrainingEntry, TrainingEntryType, AwardEntry, AwardCategory,
  NonTechnicalResponsibility, ComputerSkill,
} from "@/types";

function designationLabel(designation: SupportingStaffDesignation): string {
  return (NON_TECHNICAL_STAFF_DESIGNATION_LABELS as Record<string, string>)[designation] ?? designation;
}

const TRAINING_TYPE_MAP: Record<string, TrainingEntryType> = {
  "fdp": "FDP",
  "workshop": "WORKSHOP",
  "mooc": "MOOC",
  "certification": "CERTIFICATION",
  "skill development": "SKILL_DEVELOPMENT",
  "placement training": "PLACEMENT_TRAINING",
  // Legacy spreadsheet wording - this type was renamed from "Administrative
  // Training" to "Placement Training" (see types/core.ts), but an older
  // sheet may still say the old name.
  "administrative": "PLACEMENT_TRAINING",
  "administrative training": "PLACEMENT_TRAINING",
  "erp": "ERP",
  "erp training": "ERP",
  "office automation": "OFFICE_AUTOMATION",
  "office automation training": "OFFICE_AUTOMATION",
  "other": "OTHER",
};

const AWARD_CATEGORY_MAP: Record<string, AwardCategory> = {
  "best teacher award": "BEST_TEACHER",
  "best teacher": "BEST_TEACHER",
  "research award": "RESEARCH_AWARD",
  "appreciation certificate": "APPRECIATION_CERTIFICATE",
  "appreciation": "APPRECIATION_CERTIFICATE",
  "other": "OTHER",
};

const NON_TECHNICAL_RESPONSIBILITY_MAP: Record<string, NonTechnicalResponsibility> = {
  "office administration": "OFFICE_ADMINISTRATION",
  "student records": "STUDENT_RECORDS",
  "file management": "FILE_MANAGEMENT",
  "accounts": "ACCOUNTS",
  "purchase": "PURCHASE",
  "examination work": "EXAMINATION_WORK",
  "admission support": "ADMISSION_SUPPORT",
  "documentation": "DOCUMENTATION",
  "other": "OTHER",
};

const COMPUTER_SKILL_MAP: Record<string, ComputerSkill> = {
  "ms office": "MS_OFFICE",
  "erp": "ERP",
  "excel": "EXCEL",
  "email": "EMAIL",
  "document management": "DOCUMENT_MANAGEMENT",
  "other": "OTHER",
};

type ImportRow = {
  employeeId: string;
  legalName: string;
  nameAsPerPan: string;
  collegeEmail: string;
  password: string;
  mobileNo: string;
  designation: string;
  highestQualification: string;
  joiningDate: string;
  gender: string;
  dateOfBirth: string;
  nameAsPerAadhar: string;
  aadharNo: string;
  panNo: string;
  otherInformation?: string;
  [key: string]: string | undefined;
};

// See src/app/api/college/faculty/import/route.ts for why sane()/parseDate()
// guard this way - same lenient-Excel-date and out-of-range-year footguns apply here.
function sane(d: Date): Date | undefined {
  const year = d.getFullYear();
  return Number.isFinite(d.getTime()) && year >= 1900 && year <= 2100 ? d : undefined;
}

function parseDate(v: string | undefined): Date | undefined {
  const trimmed = v?.trim();
  if (!trimmed) return undefined;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (iso) {
    return sane(new Date(`${trimmed}T00:00:00`));
  }
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(trimmed);
  if (dmy) {
    const [, dd, mm, yyyy] = dmy;
    const d = new Date(Number(yyyy), Number(mm) - 1, Number(dd));
    return d.getMonth() === Number(mm) - 1 && d.getDate() === Number(dd) ? sane(d) : undefined;
  }
  return sane(new Date(trimmed));
}

function num(v: string | undefined): number | undefined {
  if (!v?.trim()) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function parseList(raw: string | undefined): string[] {
  return (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

// Comma-separated free text mapped against an enum's label vocabulary - items
// that don't match anything in `map` are dropped with a warning rather than
// silently discarded, same as every other unrecognized-value case in this route.
function mapList<T extends string>(
  raw: string | undefined,
  map: Record<string, T>,
  empId: string,
  label: string,
  dropped: (empId: string, label: string, raw: string | undefined) => void
): T[] {
  const items = parseList(raw);
  const matched: T[] = [];
  for (const item of items) {
    const key = map[item.toLowerCase()];
    if (key) matched.push(key);
    else dropped(empId, label, item);
  }
  return matched;
}

function qualifications(row: ImportRow): StaffQualification[] {
  return [1, 2]
    .map((i) => {
      const combined = row[`qualification${i}_degreeAndBranch`]?.trim() ?? "";
      const { course, branch } = splitDegreeAndBranch(combined);
      return {
        level: row[`qualification${i}_level`]?.trim() ?? "",
        course, branch,
        institutionName: row[`qualification${i}_university`]?.trim() ?? "",
        percentageCgpa: row[`qualification${i}_percentage`]?.trim() ?? "",
        yearOfPassing: num(row[`qualification${i}_year`]) ?? 0,
      };
    })
    .filter((q) => q.level || q.course || q.branch || q.institutionName);
}

function buildTrainingEntries(row: ImportRow): TrainingEntry[] {
  return [1, 2]
    .map((i): TrainingEntry => ({
      type: TRAINING_TYPE_MAP[(row[`training${i}_type`] ?? "").trim().toLowerCase()] ?? "OTHER",
      titleOfTheProgram: row[`training${i}_title`]?.trim() ?? "",
      nameOfTheFacultyCoordinator: row[`training${i}_organizer`]?.trim() ?? "",
      year: num(row[`training${i}_year`]) ?? 0,
    }))
    .filter((t) => t.titleOfTheProgram || t.nameOfTheFacultyCoordinator);
}

function achievementEntries(row: ImportRow): AwardEntry[] {
  return [1, 2]
    .map((i): AwardEntry => {
      // The import sheet only carries a year, and AwardEntry no longer writes the
      // legacy `year` scalar by default - keep it only when the sheet supplied
      // one (as a read-only fallback; never an empty `year: 0`).
      const year = num(row[`achievement${i}_year`]);
      return {
        category: AWARD_CATEGORY_MAP[(row[`achievement${i}_category`] ?? "").trim().toLowerCase()] ?? "OTHER",
        titleOfAward: row[`achievement${i}_title`]?.trim() ?? "",
        awardingAgencyBody: row[`achievement${i}_awardingBody`]?.trim() ?? "",
        ...(year ? { year } : {}),
      };
    })
    .filter((a) => a.titleOfAward || a.awardingAgencyBody);
}

// Builds the full SupportingStaffProfileFields object for a row - matches the
// manual "Add Staff" form's SupportingStaffProfileFields shape
// (src/types/supportingStaff.ts) so import and manual entry stay compatible.
function buildSupportingStaffProfile(
  row: ImportRow,
  empId: string,
  dropped: (empId: string, label: string, raw: string | undefined) => void
): SupportingStaffProfileFields | undefined {
  const profile: SupportingStaffProfileFields = {
    qualifications: qualifications(row),
  };

  const responsibilities = mapList(row.responsibilities, NON_TECHNICAL_RESPONSIBILITY_MAP, empId, "Responsibilities", dropped);
  const computerSkills = mapList(row.computerSkills, COMPUTER_SKILL_MAP, empId, "Computer Skills", dropped);
  const typingSpeedWpm = num(row.typingSpeedWpm);
  const training = buildTrainingEntries(row);
  const achievements = achievementEntries(row);
  const hasContent = responsibilities.length || computerSkills.length || typingSpeedWpm !== undefined || training.length || achievements.length || row.otherResponsibility?.trim() || row.otherComputerSkill?.trim();
  if (hasContent) {
    profile.nonTechnicalProfile = {
      responsibilities,
      ...(row.otherResponsibility?.trim() ? { otherResponsibility: row.otherResponsibility.trim() } : {}),
      computerSkills,
      ...(row.otherComputerSkill?.trim() ? { otherComputerSkill: row.otherComputerSkill.trim() } : {}),
      ...(typingSpeedWpm !== undefined ? { typingSpeedWpm } : {}),
      training,
      achievements,
    };
  }

  if (row.otherInformation?.trim()) profile.otherInformation = row.otherInformation.trim();

  const hasQualifications = profile.qualifications.length > 0;
  return hasQualifications || profile.nonTechnicalProfile || profile.otherInformation ? profile : undefined;
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("COLLEGE_OFFICE", "HOD");
    const body = (await readJsonBody(request)) as { records: ImportRow[] };

    if (!body.records || !Array.isArray(body.records) || body.records.length === 0) {
      return NextResponse.json({ error: "The file has no records to import." }, { status: 400 });
    }

    if (body.records.length > 500) {
      return NextResponse.json({ error: "A file can have at most 500 records. Split the file and import each part." }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeId = session.collegeId;
    // A row without a Staff Category gets the importer's usual one: the HOD's staff are Technical, the office's not.
    const roleCategory: SupportingStaffCategory = session.role === "HOD" ? "TECHNICAL" : "NON_TECHNICAL";

    const collegeDocSnap = await db.collection("colleges").doc(collegeId).get();
    const collegeType = (collegeDocSnap.data() as { type?: CollegeType } | undefined)?.type;

    // Some college types (School) have no Technical/Non-Technical split -
    // Supporting Staff there is centrally managed by Principal, so HOD has
    // nothing to import. Backstops the nav-hide in Sidebar.tsx.
    if (session.role === "HOD" && !hasSupportingStaffSplit(collegeType)) {
      return NextResponse.json(
        { error: "Supporting Staff for your college type is managed centrally by Principal" },
        { status: 403 },
      );
    }

    // The designation catalogue this import is allowed to use - this
    // college's own admin-curated Technical (HOD's Supporting Staff) or
    // Non-Technical (College Office's Non-Technical Staff) list, same split
    // the manual Add/Edit routes enforce (see DesignationCatalogCard and
    // resolveDesignation). Fetched once here, matched per row below via
    // matchDesignation instead of refetching the catalog on every row.
    // HOD's imported rows are confined to their own (or owned sub-)
    // department, same as the single "Add Staff" form and the Faculty import.
    const hodScope = session.role === "HOD" ? await getHodDepartmentScope(db, collegeId, session.uid) : null;
    if (hodScope && !hodScope.departmentName) {
      return NextResponse.json({ error: "Your account has no department assigned - contact Administration" }, { status: 400 });
    }

    // Same employee-ID rule as everywhere else (lib/firestore/employeeIds.ts): not
    // held by another staff member of this college, nor by any faculty member;
    // compared case-insensitively. Only the IDs in this file are looked up.
    const existingIds = await loadTakenEmployeeIds(db, collegeId, (body.records ?? []).map((r) => String(r.employeeId ?? "").trim()).filter(Boolean));

    // Mobile No is each person's sign-in username: unique across all staff of all colleges (staffMobile.ts) and
    // within this file. Claims taken for rows of this file - given back if the final commit fails.
    const mobilesInFile = new Map<string, number>();
    const claimedMobiles: { mobile: string; staffId: string }[] = [];

    // Every department this account may import staff into, resolved once: an HOD's
    // own department(s) plus true sub-departments (same set as the Faculty import);
    // College Office may import into any department of the college. Each row's
    // "Dept Code" is matched against it (case-insensitively) and the row is filed
    // under that department - what is STORED is the department NAME, like every
    // other staff / faculty record.
    const deptsSnap = await db.collection("colleges").doc(collegeId).collection("departments").get();
    const allDepartments = deptsSnap.docs.map((d) => d.data() as { name?: string; code?: string });
    const manageableNames = hodScope ? new Set(facultyManageableDepartmentNames(hodScope)) : null;
    const manageableDepartments = allDepartments
      .filter((d): d is { name: string; code: string } => !!d.name && !!d.code && (!manageableNames || manageableNames.has(d.name)));
    // code -> LIST, not code -> department: two departments may share a short code,
    // and a row must then be rejected rather than filed under a guess.
    const departmentsByCode = new Map<string, { name: string; code: string }[]>();
    for (const d of manageableDepartments) {
      const key = d.code.toLowerCase();
      departmentsByCode.set(key, [...(departmentsByCode.get(key) ?? []), d]);
    }
    // College Office may also file a row under an OFFICE UNIT (Exam Cell, College Office, Library, IQAC ... - Settings > Office
    // Units) by writing the unit's name in the same column. An HOD's import stays inside their own departments.
    const officeUnitNames = hodScope ? [] : allOfficeUnits(await loadOfficeUnits(db, collegeId));
    function resolveRowDepartment(raw: string | undefined): { name: string } | { error: string } {
      const code = raw?.trim();
      const codes = manageableDepartments.map((d) => d.code).join(", ");
      if (!code) return { error: `Dept Code is required - one of: ${[codes, ...officeUnitNames].filter(Boolean).join(", ")}` };
      const unit = officeUnitNames.find((u) => u.toLowerCase() === code.replace(/\s+/g, " ").toLowerCase());
      if (unit) return { name: unit };
      const candidates = departmentsByCode.get(code.toLowerCase()) ?? [];
      if (candidates.length > 1) {
        return { error: `"${code}" is the short code of more than one department (${candidates.map((d) => d.name).join(", ")}) - give them distinct codes in Departments, then import again` };
      }
      if (!candidates[0]) {
        return { error: session.role === "HOD" ? `"${code}" is not one of your departments (${codes})` : `"${code}" is not one of this college's departments` };
      }
      return { name: candidates[0].name };
    }
    // Designations limited to certain departments are matched against the row's own department.
    const designationsByDepartment = new Map<string, string[]>();
    async function designationsFor(staffCategory: SupportingStaffCategory, department: string): Promise<string[]> {
      const key = `${staffCategory}|${department}`;
      const hit = designationsByDepartment.get(key);
      if (hit) return hit;
      const names = await fetchActiveDesignationNames(db, collegeId, staffCategory, department);
      designationsByDepartment.set(key, names);
      return names;
    }

    // Designations set for some Employee Categories only (Regular / Voucher), per catalog - checked per NEW row below.
    const categoriesByCatalog = new Map<SupportingStaffCategory, Map<string, string[]>>();
    async function categoriesFor(staffCategory: SupportingStaffCategory): Promise<Map<string, string[]>> {
      const hit = categoriesByCatalog.get(staffCategory);
      if (hit) return hit;
      const m = await fetchDesignationCategories(db, collegeId, staffCategory);
      categoriesByCatalog.set(staffCategory, m);
      return m;
    }

    const now = new Date();
    const failed: { row: number; employeeId: string; error: string }[] = [];
    const warnings: { row: number; employeeId: string; warning: string }[] = [];

    // Firebase Auth accounts created mid-loop for rows with a Password column -
    // tracked separately (see src/app/api/college/faculty/import/route.ts for
    // the same pattern) so they can be torn back down if the batch commit
    // below fails, rather than left stranded and blocking any retry with the
    // same email ("email already exists").
    const createdAuthUids: string[] = [];
    const created: string[] = [];

    const batch = new ChunkedBatch(db);

    for (let i = 0; i < body.records.length; i++) {
      const row = body.records[i];
      const rowNum = i + 2;

      // A value that breaks its column's stated constraint rejects the whole
      // row, rather than importing the record with that one field quietly
      // missing - see the matching gate below.
      const rowErrors: string[] = [];
      const dropped = (_empId: string, label: string, raw: string | undefined) => {
        rowErrors.push(`${label}: invalid value ("${raw?.trim()}")`);
      };

      // Each cell is held to the option set its template column states; a value
      // outside it is dropped with a warning rather than stored, so an import
      // can't produce a status the Add/Edit dropdowns could never show.
      const checkOption = (raw: string | undefined, options: readonly string[], label: string) => {
        if (!raw?.trim()) return undefined;
        const matched = matchOption(raw, options);
        if (!matched) dropped(empId, label, raw);
        return matched;
      };
      // Excel turns a long number column into "9E+09" on export - expanded back
      // to digits so the stored value is dialable, and flagged, since the sheet
      // itself has already lost the original digits.
      const checkPhone = (raw: string | undefined, label: string) => {
        if (!raw?.trim()) return undefined;
        if (isScientificNotation(raw)) {
          warnings.push({
            row: rowNum, employeeId: empId,
            warning: `${label} was stored by Excel as a number ("${raw.trim()}") and has lost its original digits - imported as ${normalizeDigits(raw)}; format that column as Text and re-upload to correct it.`,
          });
        }
        return normalizeDigits(raw);
      };

      // Required field validation - every column in the template
      // (src/lib/supportingStaff/csvColumns.ts PERSONAL_COLUMNS) is mandatory
      // except Name (as per PAN) and Name (as per Aadhar), which are optional.
      // Employee ID and College Email are optional (most staff sign in with their Mobile No); Mobile No is required.
      // A row is reported by its Employee ID, else its Mobile No.
      const rowMobile = normalizeStaffMobile(normalizeDigits(row.mobileNo ?? "") ?? "");
      const typedEmployeeId = String(row.employeeId ?? "").trim();
      const rowKey = typedEmployeeId || rowMobile || String(row.mobileNo ?? "").trim() || "-";
      if (!row.mobileNo?.trim() || !PHONE_REGEX.test(rowMobile)) { failed.push({ row: rowNum, employeeId: rowKey, error: "Mobile No is required (it is the sign-in username) and must be exactly 10 digits, starting with 6, 7, 8 or 9" }); continue; }
      if (mobilesInFile.has(rowMobile)) { failed.push({ row: rowNum, employeeId: rowKey, error: `Mobile No ${rowMobile} is repeated in this file (row ${mobilesInFile.get(rowMobile)}) - each staff member needs their own` }); continue; }
      row.legalName = formatNameWithTitle(row.legalName); // Name-case standard
      if (!row.legalName?.trim()) { failed.push({ row: rowNum, employeeId: rowKey, error: "Full Name (as per SSC) is required" }); continue; }
      if (row.collegeEmail?.trim() && !EMAIL_REGEX.test(row.collegeEmail.trim())) { failed.push({ row: rowNum, employeeId: rowKey, error: "College Email is not valid (e.g. name@example.com) - or leave it blank" }); continue; }
      if (!row.password?.trim() || row.password.trim().length < 8) { failed.push({ row: rowNum, employeeId: rowKey, error: "Login Password is required and must be at least 8 characters" }); continue; }
      if (!row.designation?.trim()) { failed.push({ row: rowNum, employeeId: rowKey, error: "Designation is required" }); continue; }
      if (!row.highestQualification?.trim()) { failed.push({ row: rowNum, employeeId: rowKey, error: "Highest Qualification is required" }); continue; }
      if (!row.joiningDate?.trim()) { failed.push({ row: rowNum, employeeId: rowKey, error: "Date of Joining Institution is required" }); continue; }
      if (!row.gender?.trim()) { failed.push({ row: rowNum, employeeId: rowKey, error: "Gender is required" }); continue; }
      if (!row.dateOfBirth?.trim()) { failed.push({ row: rowNum, employeeId: rowKey, error: "Date of Birth is required" }); continue; }
      if (!row.aadharNo?.trim() || !AADHAR_REGEX.test(normalizeDigits(row.aadharNo) ?? "")) { failed.push({ row: rowNum, employeeId: rowKey, error: "Aadhar No must be exactly 12 digits" }); continue; }
      if (!row.panNo?.trim() || !PAN_REGEX.test(row.panNo.trim().toUpperCase())) { failed.push({ row: rowNum, employeeId: rowKey, error: "PAN No must be 5 letters, 4 digits, then 1 letter (e.g. ABCDE1234F)" }); continue; }

      // `empId` names the row in messages (Employee ID, else Mobile No); typedEmployeeId is what is stored ("" = none).
      const empId = rowKey;
      const deptResolution = resolveRowDepartment(row.departmentCode);
      if ("error" in deptResolution) { failed.push({ row: rowNum, employeeId: empId, error: deptResolution.error }); continue; }
      const department = deptResolution.name;
      if (typedEmployeeId && existingIds.has(typedEmployeeId.toLowerCase())) {
        failed.push({ row: rowNum, employeeId: empId, error: "Employee ID already exists" });
        continue;
      }

      // Map designation - held to this college's own admin-curated catalog
      // for this importer's Technical/Non-Technical category
      // (allowedDesignations), not free text (matchDesignation normalizes
      // case/punctuation/spacing, same shared helper the manual Add/Edit
      // routes use via resolveDesignation) - anything else rejects the row
      // rather than storing it as typed.
      const staffCategory = row.staffCategory?.trim() ? matchStaffCategory(row.staffCategory) : roleCategory;
      if (!staffCategory) { failed.push({ row: rowNum, employeeId: empId, error: "Staff Category must be Technical or Non-Technical" }); continue; }
      const staffGroup = row.staffGroup?.trim() ? matchStaffGroup(row.staffGroup) : defaultStaffGroup(session.role);
      if (!staffGroup) { failed.push({ row: rowNum, employeeId: empId, error: "Staff Group must be Department, College or Admin" }); continue; }
      if (!canRoleCreateSupportingStaff(session.role, staffCategory, staffGroup)) {
        failed.push({ row: rowNum, employeeId: empId, error: session.role === "HOD" ? "You can add only Department staff" : "The HOD adds Department staff - use College or Admin" });
        continue;
      }
      const designationResult = matchDesignation(row.designation, await designationsFor(staffCategory, department), staffCategory);
      if ("error" in designationResult) {
        failed.push({ row: rowNum, employeeId: empId, error: designationResult.error });
        continue;
      }
      const designation: SupportingStaffDesignation = designationResult.name;

      const status: FacultyStatus = "ACTIVE";

      const joiningDate = parseDate(row.joiningDate);
      if (!joiningDate) { failed.push({ row: rowNum, employeeId: empId, error: "Invalid Date of Joining Institution - use YYYY-MM-DD" }); continue; }
      const dateOfBirth = parseDate(row.dateOfBirth);
      if (!dateOfBirth) dropped(empId, "Date of Birth", row.dateOfBirth);

      // Computed here, ABOVE the gate, not inline in the payload literal below:
      // that literal is built after the gate, so a constraint failing there was
      // recorded too late to reject the row - an invalid Gender ("M") was
      // dropped and the record imported with it blank.
      checkPhone(row.mobileNo, "Mobile No"); // only for its "Excel turned it into a number" warning; rowMobile is stored
      const vGender = checkOption(row.gender, GENDER_OPTIONS, "Gender");
      // Optional column: blank = not set yet; a value given must be Regular or Voucher.
      const vEmployeeCategory = matchStaffEmployeeCategory(row.employeeCategory);
      if (row.employeeCategory?.trim() && !vEmployeeCategory) dropped(empId, "Employee Category", row.employeeCategory);
      const categoryError = categoryMismatchError(designation, (await categoriesFor(staffCategory)).get(designation), vEmployeeCategory, "STAFF");
      if (categoryError) { failed.push({ row: rowNum, employeeId: empId, error: categoryError }); continue; }

      // Every constraint the template states has now been checked. Anything
      // that failed one rejects the row here - before the login below, so a
      // skipped row can't leave an orphaned Firebase Auth account behind.
      if (rowErrors.length > 0) {
        failed.push({ row: rowNum, employeeId: empId, error: rowErrors.join("; ") });
        continue;
      }

      // Login creation - mandatory now that Login Password is a required
      // column, so every imported row gets a login account immediately, no
      // separate login-setup step needed afterward. A failure here (e.g. the
      // email is already registered to some other Auth account) rejects the
      // whole row for correction, same as every other constraint above.
      const passwordRaw = row.password.trim();
      const docRef = db.collection("colleges").doc(collegeId).collection("supportingStaff").doc();
      // No College Email: a synthetic sign-in address; they sign in with their Mobile No (or Employee ID).
      const collegeEmail = row.collegeEmail?.trim().toLowerCase() ?? "";
      const loginEmail = collegeEmail || staffLoginEmailFor(docRef.id);

      // The Mobile No is claimed BEFORE the login is made, so a number another staff member holds (in any college)
      // rejects the row without leaving an Auth user behind.
      try {
        await reserveStaffMobile(db, collegeId, rowMobile, docRef.id);
      } catch (err) {
        if (!isStaffMobileTaken(err)) throw err;
        failed.push({ row: rowNum, employeeId: empId, error: err.userMessage });
        continue;
      }
      claimedMobiles.push({ mobile: rowMobile, staffId: docRef.id });
      // Name (as per PAN) is optional - stored on the record verbatim (falls
      // back to "" when blank). The login account's display name follows
      // Full Name (as per SSC) first, same precedence as the manual Add form
      // (finalName) and supportingStaffDisplayName() - row.legalName is
      // already guaranteed non-blank by the required-field check above.
      const staffName = row.nameAsPerPan?.trim() ?? "";
      const finalName = row.legalName.trim() || staffName || "";
      let userUid: string;
      try {
        userUid = await createFirebaseUser(loginEmail, passwordRaw, finalName);
        createdAuthUids.push(userUid);
      } catch (err) {
        const badBody = badBodyResponse(err);
        if (badBody) return badBody;
        const message = err && typeof err === "object" && "code" in err && err.code === "auth/email-already-exists"
          ? "an account with this email already exists"
          : err instanceof Error ? err.message : "unknown error";
        failed.push({ row: rowNum, employeeId: empId, error: `Login not created - ${message}` });
        await releaseStaffMobile(db, collegeId, rowMobile, docRef.id);
        claimedMobiles.pop();
        continue;
      }

      const payload: Record<string, unknown> = {
        userUid,
        collegeId,
        department,
        employeeId: typedEmployeeId,
        nameAsPerPan: staffName,
        mobileNo: rowMobile,
        staffCategory,
        staffGroup,
        employeeCategory: vEmployeeCategory,
        designation,
        highestQualification: row.highestQualification.trim(),
        // Computed from Date of Joining, never taken from the sheet - same as
        // Faculty's totalYearsOfExperience (src/app/api/college/faculty/import/route.ts).
        // No "previous experience entries" concept exists for Supporting Staff.
        totalYearsOfExperience: experienceBreakdown(undefined, joiningDate).total,
        joiningDate,
        status,
        gender: vGender,
        dateOfBirth: dateOfBirth || undefined,
        legalName: row.legalName.trim(),
        nameAsPerAadhar: row.nameAsPerAadhar?.trim() || undefined,
        aadharNo: normalizeDigits(row.aadharNo),
        panNo: row.panNo.trim().toUpperCase(),
        collegeEmail,
        supportingStaffProfile: buildSupportingStaffProfile(row, empId, dropped),
        createdAt: now,
        updatedAt: now,
      };

      for (const key of Object.keys(payload)) {
        if (payload[key] === undefined) delete payload[key];
      }

      batch.set(docRef, payload);

      if (userUid) {
        const userRef = db.collection("colleges").doc(collegeId).collection("users").doc(userUid);
        batch.set(userRef, {
          uid: userUid,
          collegeId,
          name: finalName,
          email: loginEmail,
          role: "COLLEGE_STAFF",
          designation: designationLabel(designation),
          department,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        });
        const sysUserRef = db.collection("systemUsers").doc(userUid);
        batch.set(sysUserRef, {
          uid: userUid,
          role: "COLLEGE_STAFF",
          collegeId,
          email: loginEmail,
          name: finalName,
        });
      }

      if (typedEmployeeId) existingIds.add(typedEmployeeId.toLowerCase());
      mobilesInFile.set(rowMobile, rowNum);
      created.push(empId);
    }

    try {
      await batch.commit();
    } catch (commitErr) {
      if (createdAuthUids.length > 0) {
        const { getAdminAuth } = await import("@/lib/firebase/admin");
        const auth = await getAdminAuth();
        await Promise.all(createdAuthUids.map((uid) =>
          auth.deleteUser(uid).catch((cleanupErr) =>
            console.error(`[supporting-staff/import POST] Failed to roll back orphaned Auth user ${uid}:`, cleanupErr)
          )
        ));
      }
      await Promise.all(claimedMobiles.map((c) => releaseStaffMobile(db, collegeId, c.mobile, c.staffId)));
      throw commitErr;
    }

    return NextResponse.json({ created: created.length, failed, warnings }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    const authErr = firebaseAuthErrorResponse(err);
    if (authErr) return authErr;
    console.error("[supporting-staff/import POST]", err);
    const detail = process.env.NODE_ENV !== "production" ? `: ${err instanceof Error ? err.message : String(err)}` : "";
    return NextResponse.json({ error: `Internal error${detail}` }, { status: 500 });
  }
}
