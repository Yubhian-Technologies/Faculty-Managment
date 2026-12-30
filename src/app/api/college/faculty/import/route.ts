export const dynamic = "force-dynamic";
export const maxDuration = 300;

import { firebaseAuthErrorResponse } from "@/lib/http/firebaseErrors";
import { standardizeNameFields } from "@/lib/names/personName";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { OFFICE_FACULTY_MESSAGE, isOfficeOwnedFaculty } from "@/lib/faculty/facultyGroup";
import { getAdminDb } from "@/lib/firebase/admin";
import { UNIVERSITY_ADMINISTRATION } from "@/lib/departments/universityAdministration";
import { loadTakenEmployeeIds } from "@/lib/firestore/employeeIds";
import { createPersonWithLogin } from "@/lib/people/createPerson";
import { runImportJobs, type ImportJob } from "@/lib/people/importRows";
import { loadDepartmentIndex } from "@/lib/departments/stampIds";
import { importMobileWarnings, type ImportMobileRow } from "@/lib/faculty/mobileDuplicate";
import { actorOf } from "@/lib/audit/actorOf";
import { writeAuditLog } from "@/lib/audit/writeAuditLog";
import {
  matchOption, normalizeDigits, isScientificNotation,
  GENDER_OPTIONS, RATIFICATION_STATUS_OPTIONS,
} from "@/lib/import/fieldConstraints";
import { fetchActiveDesignationNames, fetchFacultyDesignationCategories, matchDesignation } from "@/lib/designations/validate";
import { categoryMismatchError } from "@/lib/designations/categoryMap";
import { fetchActiveHonorificNames, matchHonorific } from "@/lib/honorifics/validate";
import { honorificForPhd } from "@/lib/faculty/phdHonorific";
import { buildPersonalDetailsUpdate, type PersonalDetailsInput } from "@/lib/firestore/personalDetails";
import { PHONE_REGEX, EMAIL_REGEX, PAN_REGEX, AADHAR_REGEX } from "@/lib/validations";
import { getHodDepartmentScope, facultyManageableDepartmentNames } from "@/lib/departments/scope";
import { normalizeHighestQualification } from "@/lib/faculty/highestQualification";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import type { Designation } from "@/types";
import { EMPLOYEE_CATEGORY_LABELS, EMPLOYEE_CATEGORY_VALUES, EMPLOYEE_CATEGORY_ERROR_MESSAGE } from "@/types";

type ImportRow = {
  employeeId: string;
  honorific?: string;
  departmentCode?: string;
  legalName: string;
  nameAsPerPan?: string;
  collegeEmail: string;
  password: string;
  mobileNo: string;
  designation: string;
  highestQualification: string;
  employeeCategory: string;
  joiningDate: string;
  gender: string;
  dateOfBirth: string;
  nameAsPerAadhar?: string;
  aadharNo: string;
  panNo: string;
  ratificationStatus: string;
};

// Accepts the template's DD-MM-YYYY format (DD/MM/YYYY too - what Excel
// re-saves a date cell as under an Indian locale), and still falls back to
// the older YYYY-MM-DD format so sheets built against a previous version of
// the template keep importing - otherwise a malformed string silently
// becomes a JS "Invalid Date" object that isn't caught by any `undefined`
// check and throws when Firestore serializes it, failing the entire batch
// instead of just this row.
//
// The final generic-parse fallback is dangerously lenient: V8 happily accepts
// e.g. a typo'd 5-digit-year "20110-04-15" as a *valid* Date (year 20110)
// rather than rejecting it, since it's not NaN - but that's far outside
// Firestore Timestamp's max (year 9999), and blows up batch.commit() for the
// whole import. sane() rejects anything outside a plausible human-date range.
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
    // Guard against JS's silent day/month rollover (e.g. Feb 30 -> Mar 2).
    return d.getMonth() === Number(mm) - 1 && d.getDate() === Number(dd) ? sane(d) : undefined;
  }
  return sane(new Date(trimmed));
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE");
    const body = (await readJsonBody(request)) as { records: ImportRow[] };

    if (!body.records || !Array.isArray(body.records) || body.records.length === 0) {
      return NextResponse.json({ error: "The file has no records to import." }, { status: 400 });
    }

    if (body.records.length > 500) {
      return NextResponse.json({ error: "A file can have at most 500 records. Split the file and import each part." }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeId = session.collegeId;

    // Every department this account may import faculty into, resolved once
    // up front: an HOD's own department(s) plus true sub-departments
    // (facultyManageableDepartmentNames - never a managed/grouped branch,
    // which stays that branch's own dedicated HOD's roster); Principal/Vice
    // Principal/Super Admin may import into any department in the college.
    // Matched per-row below against the template's "Dept Code" column, so one
    // file can cover more than one department instead of the whole batch
    // landing in a single department picked up front.
    const deptsSnap = await db.collection("colleges").doc(collegeId).collection("departments").get();
    const allDepartments = deptsSnap.docs.map((d) => d.data() as { name?: string; code?: string });

    let manageableDepartments: { name: string; code: string }[];
    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, collegeId, session.uid);
      const manageableNames = new Set(facultyManageableDepartmentNames(scope));
      manageableDepartments = allDepartments
        .filter((d): d is { name: string; code: string } => !!d.name && !!d.code && manageableNames.has(d.name));
      if (manageableDepartments.length === 0) {
        return NextResponse.json({ error: "Your account has no department set - ask your Principal to assign one before importing faculty" }, { status: 400 });
      }
    } else {
      manageableDepartments = [...allDepartments
        .filter((d): d is { name: string; code: string } => !!d.name && !!d.code), UNIVERSITY_ADMINISTRATION];
    }
    // Dept Code -> department, case-insensitively: the sheet says "cse", the
    // department is recorded as "CSE", and those are the same department.
    //
    // Built as code -> LIST, not code -> department, because two departments
    // in one college can carry the same short code (VISHNU DENTAL COLLEGE has
    // "GM" on both General Medicine and General Pathology). Collapsing those
    // into a Map lets the second silently overwrite the first, so every row
    // for one of them is filed under the other with nothing to catch it.
    // An ambiguous code is rejected per row instead - see resolveRowDepartment.
    const departmentsByCode = new Map<string, { name: string; code: string }[]>();
    for (const d of manageableDepartments) {
      const key = d.code.toLowerCase();
      departmentsByCode.set(key, [...(departmentsByCode.get(key) ?? []), d]);
    }

    // Resolves one row's Dept Code cell to the department it should be filed
    // under. The Dept Code column exists so one sheet can cover several
    // departments; what gets STORED is always the department NAME - every
    // faculty query in the app (lib/departments/scope.ts, api/college/faculty,
    // the manual Add Faculty form at hod/faculty/new/page.tsx) filters on
    // `department` by name, never by code.
    //
    // It used to store the short CODE for a Principal/Vice Principal/College
    // Admin/Super Admin import, on the belief that Principal-created records
    // were already stored that way. They are not - the manual Add Faculty
    // form sends the name whoever is using it. A code-stored record therefore
    // matched nothing: the department's own Faculty page read "No faculty in
    // this department" while the records sat right there in Firestore.
    function resolveRowDepartment(raw: string | undefined): { name: string } | { error: string } {
      const code = raw?.trim();
      if (!code) {
        // Always explicit, even for a single-department HOD: a blank cell
        // silently defaulting to "your own department" is exactly what let a
        // sheet mixing several departments' faculty (e.g. CSE rows with no
        // Dept Code filled in) get every one of those rows misfiled under
        // whichever single department the importing HOD happens to head,
        // with no error to catch it.
        return { error: `Dept Code is required - one of: ${manageableDepartments.map((d) => d.code).join(", ")}` };
      }
      const candidates = departmentsByCode.get(code.toLowerCase()) ?? [];
      if (candidates.length > 1) {
        // Fail the row rather than guess. Filing it under the wrong department
        // is worse than not filing it: the faculty member shows up on another
        // department's roster and nobody has a reason to look for them.
        return {
          error: `"${code}" is the short code of more than one department (${candidates.map((d) => d.name).join(", ")}) - give them distinct codes in Departments, then import again`,
        };
      }
      const matched = candidates[0];
      if (!matched) {
        return {
          error: session.role === "HOD"
            ? `"${code}" is not one of your departments (${manageableDepartments.map((d) => d.code).join(", ")})`
            : `"${code}" is not one of this college's departments`,
        };
      }
      return { name: matched.name };
    }

    // Existing employeeIds/collegeEmails to detect duplicates - lowercased, since
    // "VIT001"/"vit001" or two different casings of the same email are the same
    // real-world identifier and Firestore would otherwise let both through as
    // separate documents. employeeId follows the one rule faculty and staff share
    // (lib/firestore/employeeIds.ts): unique across every college among faculty -
    // the public faculty-profile link is keyed on employeeId alone (see
    // /api/public/faculty-public) - and not shared with this college's supporting
    // staff. Only the IDs in this file are looked up; the importer used to scan
    // every faculty member of every college on every call.
    const [facultyEmailSnap, takenIds] = await Promise.all([
      db.collection("colleges").doc(collegeId).collection("facultyMembers").select("collegeEmail").get(),
      loadTakenEmployeeIds(db, collegeId, (body.records ?? []).map((r) => r.employeeId ?? "")),
    ]);
    const existingIds = takenIds;
    const existingEmails = new Set(
      facultyEmailSnap.docs.map((d) => (d.data() as { collegeEmail?: string }).collegeEmail?.toLowerCase()).filter((v): v is string => !!v)
    );

    // The designation catalogue this college's Faculty template allows - the
    // same admin-curated list the manual Add form's dropdown (and its own
    // server-side validation) offers (see DesignationCatalogCard) - no
    // hardcoded list, no "Other" any more. Fetched once here, matched per row
    // below via matchDesignation (same shared helper the manual Add/Edit
    // routes use, just without refetching the catalog on every row).
    const allowedTeachingDesignations = await fetchActiveDesignationNames(db, collegeId, "FACULTY");
    // Designations set for some Employee Categories only - checked per NEW row below (the import never updates a record).
    const designationCategories = await fetchFacultyDesignationCategories(db, collegeId);
    // This college's own admin-curated Honorific Catalog (see
    // HonorificsCatalogCard) - fetched once here, matched per row below via
    // matchHonorific. Honorific is optional, unlike Designation: a blank cell
    // is simply left unset, never rejected.
    const allowedHonorifics = await fetchActiveHonorificNames(db, collegeId);

    const now = new Date();
    const departmentIndex = await loadDepartmentIndex(db, collegeId);
    // Rows that passed validation; each is then created on its own (login + record + Employee ID claim).
    const jobs: ImportJob[] = [];
    const failed: { row: number; employeeId: string; error: string }[] = [];
    const warnings: { row: number; employeeId: string; warning: string }[] = [];
    const mobileRows: ImportMobileRow[] = [];

    for (let i = 0; i < body.records.length; i++) {
      const row = body.records[i];
      const rowNum = i + 2; // 1-indexed + header row

      // A value was provided but couldn't be parsed - record it was silently
      // dropped instead of just proceeding, so a typo (e.g. a mistyped year)
      // doesn't disappear without a trace the way it used to.
      // A value that breaks its column's stated constraint rejects the whole
      // row. Importing the record with that one field quietly missing left a
      // half-correct faculty member on the list with nothing to show which
      // cell had been discarded; the row is skipped instead and offered back
      // for correction.
      const rowErrors: string[] = [];
      const dropped = (_empId: string, label: string, raw: string | undefined) => {
        rowErrors.push(`${label}: invalid value ("${raw?.trim()}")`);
      };

      // Required field validation - every column in the trimmed-down template
      // (src/lib/faculty/csvColumns.ts getFacultyImportColumns) is mandatory.
      if (!row.employeeId?.trim()) { failed.push({ row: rowNum, employeeId: "-", error: "Employee ID is required" }); continue; }
      if (!row.legalName?.trim()) { failed.push({ row: rowNum, employeeId: row.employeeId, error: "Full Name (as per SSC) is required" }); continue; }
      standardizeNameFields(row); // Name-case standard: upper-case name, title in its own field
      // Name (as per PAN) is optional and independent of Full Name (as per SSC),
      // which is the only identity/display name (see finalName below) - a blank
      // PAN column is simply left unset, never filled in from legalName.
      if (!row.collegeEmail?.trim() || !EMAIL_REGEX.test(row.collegeEmail.trim())) { failed.push({ row: rowNum, employeeId: row.employeeId, error: "Valid College Email is required (e.g. name@example.com)" }); continue; }
      if (!row.password?.trim() || row.password.trim().length < 8) { failed.push({ row: rowNum, employeeId: row.employeeId, error: "Login Password is required and must be at least 8 characters" }); continue; }
      if (!row.mobileNo?.trim() || !PHONE_REGEX.test(normalizeDigits(row.mobileNo) ?? "")) { failed.push({ row: rowNum, employeeId: row.employeeId, error: "Mobile No must be exactly 10 digits, starting with 6, 7, 8 or 9" }); continue; }
      if (!row.designation?.trim()) { failed.push({ row: rowNum, employeeId: row.employeeId, error: "Designation is required" }); continue; }
      if (!row.highestQualification?.trim()) { failed.push({ row: rowNum, employeeId: row.employeeId, error: "Highest Qualification is required" }); continue; }
      if (!row.employeeCategory?.trim()) { failed.push({ row: rowNum, employeeId: row.employeeId, error: `Employee Category is required - ${EMPLOYEE_CATEGORY_ERROR_MESSAGE}` }); continue; }
      if (!row.joiningDate?.trim()) { failed.push({ row: rowNum, employeeId: row.employeeId, error: "Date of Joining Institution is required" }); continue; }
      if (!row.gender?.trim()) { failed.push({ row: rowNum, employeeId: row.employeeId, error: "Gender is required" }); continue; }
      if (!row.dateOfBirth?.trim()) { failed.push({ row: rowNum, employeeId: row.employeeId, error: "Date of Birth is required" }); continue; }
      if (!row.aadharNo?.trim() || !AADHAR_REGEX.test(normalizeDigits(row.aadharNo) ?? "")) { failed.push({ row: rowNum, employeeId: row.employeeId, error: "Aadhar No must be exactly 12 digits" }); continue; }
      if (!row.panNo?.trim() || !PAN_REGEX.test(row.panNo.trim().toUpperCase())) { failed.push({ row: rowNum, employeeId: row.employeeId, error: "PAN No must be 5 letters, 4 digits, then 1 letter (e.g. ABCDE1234F)" }); continue; }
      if (!row.ratificationStatus?.trim()) { failed.push({ row: rowNum, employeeId: row.employeeId, error: "Ratification Status is required" }); continue; }
      const deptResolution = resolveRowDepartment(row.departmentCode);
      if ("error" in deptResolution) { failed.push({ row: rowNum, employeeId: row.employeeId, error: deptResolution.error }); continue; }

      const empId = row.employeeId.trim();
      if (existingIds.has(empId.toLowerCase())) {
        failed.push({ row: rowNum, employeeId: empId, error: "Employee ID already exists" });
        continue;
      }
      const loginEmailKey = row.collegeEmail.trim().toLowerCase();
      if (existingEmails.has(loginEmailKey)) {
        failed.push({ row: rowNum, employeeId: empId, error: "College Email already belongs to another faculty member" });
        continue;
      }

      // Map designation - held to this college's own admin-curated catalog,
      // not free text (matchDesignation normalizes case/punctuation/spacing,
      // same as the manual Add/Edit routes' resolveDesignation) - anything
      // else rejects the row rather than being stored as whatever text was typed.
      const designationResult = matchDesignation(row.designation, allowedTeachingDesignations, "FACULTY");
      if ("error" in designationResult) {
        failed.push({ row: rowNum, employeeId: empId, error: designationResult.error });
        continue;
      }
      const designation: Designation = designationResult.name;

      // Honorific - optional, only validated against the catalog when a
      // non-blank value was actually given (unlike Designation, a blank
      // cell is never rejected).
      let resolvedHonorific: string | undefined;
      if (row.honorific?.trim()) {
        const honorificResult = matchHonorific(row.honorific, allowedHonorifics);
        if ("error" in honorificResult) {
          failed.push({ row: rowNum, employeeId: empId, error: honorificResult.error });
          continue;
        }
        resolvedHonorific = honorificResult.name;
      }
      // A Ph.D with no honorific in the sheet gets the college's own "Dr" entry (lib/faculty/phdHonorific.ts); one given is kept.
      if (!row.honorific?.trim()) {
        resolvedHonorific = honorificForPhd({ isPhd: normalizeHighestQualification(row.highestQualification) === "Ph.D", honorific: undefined }, allowedHonorifics) ?? undefined;
      }

      // Employee Category - the same closed set the Add/Edit form and PATCH
      // enforce (EMPLOYEE_CATEGORY_LABELS). The cell may hold the label
      // ("Part Time") or the stored key ("PART_TIME"); matchOption's
      // case/punctuation-insensitive compare resolves both to the label.
      const categoryLabel = matchOption(row.employeeCategory, Object.values(EMPLOYEE_CATEGORY_LABELS));
      const employeeCategory = EMPLOYEE_CATEGORY_VALUES.find((k) => EMPLOYEE_CATEGORY_LABELS[k] === categoryLabel);
      if (!employeeCategory) {
        failed.push({
          row: rowNum, employeeId: empId,
          error: `Employee Category "${row.employeeCategory.trim()}" is not valid - ${EMPLOYEE_CATEGORY_ERROR_MESSAGE}`,
        });
        continue;
      }

      if (session.role === "COLLEGE_OFFICE" && !isOfficeOwnedFaculty({ employeeCategory })) {
        failed.push({ row: rowNum, employeeId: empId, error: OFFICE_FACULTY_MESSAGE });
        continue;
      }
      const categoryError = categoryMismatchError(designation, designationCategories.get(designation), employeeCategory);
      if (categoryError) {
        failed.push({ row: rowNum, employeeId: empId, error: categoryError });
        continue;
      }

      // Parse dates
      const joiningDate = parseDate(row.joiningDate);
      if (!joiningDate) { failed.push({ row: rowNum, employeeId: empId, error: "Invalid Date of Joining Institution - use DD-MM-YYYY" }); continue; }

      const docRef = db.collection("colleges").doc(collegeId).collection("facultyMembers").doc();

      // Personal/statutory details - same shared shape the Add/Edit forms use.
      // dateOfBirth is run through the route's robust parseDate() and set
      // directly; the rest go through buildPersonalDetailsUpdate (string
      // fields, PAN uppercasing).
      const dob = parseDate(row.dateOfBirth);
      if (!dob) dropped(empId, "Date of Birth", row.dateOfBirth);
      // Each cell is held to the option set its template column states. A
      // value outside that set is dropped with a warning rather than stored -
      // "yes" in a Ratified / Not Ratified column is a guess about intent, and
      // storing it produced statuses the Add/Edit dropdowns can never show.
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

      const personalInput: PersonalDetailsInput = {
        gender: checkOption(row.gender, GENDER_OPTIONS, "Gender"),
        legalName: row.legalName.trim(),
        nameAsPerAadhar: row.nameAsPerAadhar?.trim() || undefined,
        nameAsPerPan: row.nameAsPerPan?.trim() || undefined,
        aadharNo: normalizeDigits(row.aadharNo),
        panNo: row.panNo.trim().toUpperCase(),
        ratificationStatus: checkOption(row.ratificationStatus, RATIFICATION_STATUS_OPTIONS, "Ratification Status"),
      };

      // Every constraint the template states has now been checked. Anything
      // that failed one rejects the row here - before the login below, so a
      // skipped row can't leave an orphaned Firebase Auth account behind.
      if (rowErrors.length > 0) {
        failed.push({ row: rowNum, employeeId: empId, error: rowErrors.join("; ") });
        continue;
      }

      // The name used everywhere this record is displayed/copied from (login
      // account, teaching assignments, sections, etc.) - Full Name (as per
      // SSC) is the only identity/display name (required above),
      // honorific-prefixed via facultyDisplayName() same as every other
      // display of this record.
      const finalName = facultyDisplayName({ legalName: row.legalName, honorific: resolvedHonorific });

      // Every imported row gets a login (Panel Member) - Login Password is a required column.
      const passwordRaw = row.password.trim();
      const loginEmail = loginEmailKey;

      const payload: Record<string, unknown> = {
        collegeId,
        department: deptResolution.name,
        employeeId: empId,
        // Name (as per PAN) is stored by buildPersonalDetailsUpdate below
        // (nameAsPerPan), verbatim and only when given. The display name is
        // always legalName - see finalName above and facultyDisplayName().
        collegeEmail: loginEmail,
        mobileNo: checkPhone(row.mobileNo, "Mobile No") ?? "",
        ...(resolvedHonorific ? { honorific: resolvedHonorific } : {}),
        designation,
        employeeCategory,
        highestQualification: normalizeHighestQualification(row.highestQualification),
        joiningDate,
        status: "ACTIVE",
        ...buildPersonalDetailsUpdate(personalInput),
        ...(dob ? { dateOfBirth: dob } : {}),
        createdAt: now,
        updatedAt: now,
      };

      // Remove undefined values
      for (const key of Object.keys(payload)) {
        if (payload[key] === undefined) delete payload[key];
      }

      mobileRows.push({ row: rowNum, employeeId: empId, mobileNo: String(payload.mobileNo ?? ""), id: docRef.id });

      jobs.push({
        row: rowNum,
        employeeId: empId,
        run: () => createPersonWithLogin(db, departmentIndex, {
          collegeId,
          collection: "facultyMembers",
          ref: docRef,
          record: payload,
          employeeId: empId,
          login: { email: loginEmail, password: passwordRaw, name: finalName, role: "PANEL_MEMBER", profile: { department: deptResolution.name } },
        }),
      });

      existingIds.add(empId.toLowerCase()); // prevent duplicates within the same batch
      existingEmails.add(loginEmailKey);
    }

    const run = await runImportJobs(jobs);
    failed.push(...run.failed);
    warnings.push(...await importMobileWarnings(db, collegeId, mobileRows, new Set(run.failed.map((f) => f.row))));
    warnings.sort((x, y) => x.row - y.row);
    failed.sort((x, y) => x.row - y.row);
    if (run.createdIds.length > 0) {
      const actor = await actorOf(db, collegeId, session.uid);
      await writeAuditLog(db, collegeId, {
        action: "FACULTY_IMPORTED", performedBy: session.uid, performedByName: actor.name,
        details: { count: run.createdIds.length, failed: failed.length, ids: run.createdIds },
      });
    }

    return NextResponse.json({ created: run.createdIds.length, failed, warnings }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    const authErr = firebaseAuthErrorResponse(err);
    if (authErr) return authErr;
    console.error("[faculty/import POST]", err);
    const detail = process.env.NODE_ENV !== "production" ? `: ${err instanceof Error ? err.message : String(err)}` : "";
    return NextResponse.json({ error: `Internal error${detail}` }, { status: 500 });
  }
}
