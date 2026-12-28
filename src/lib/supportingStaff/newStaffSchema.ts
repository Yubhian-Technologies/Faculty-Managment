import { z } from "zod";
import { istDateKey } from "@/lib/attendance/istTime";
import { normalizeStudentMobile } from "@/lib/students/studentMobile";
import { toDateInputValue } from "@/lib/utils";
import { FACULTY_STATUS_LABELS } from "@/types";
import { STAFF_EMPLOYEE_CATEGORY_ERROR_MESSAGE, STAFF_EMPLOYEE_CATEGORY_VALUES } from "@/types/supportingStaff";
import { AADHAR_REGEX, APAAR_REGEX, EMAIL_REGEX, HEIGHT_REGEX, PAN_REGEX, PHONE_REGEX } from "@/lib/validations";

// Server-side check + clean-up of Add and Edit Supporting Staff: types, formats, sense and
// cross-field rules in one place. The forms' own checks are for the user's convenience only.

const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;

/** Free-text fields an edit stores as sent - only their type is checked. */
const PLAIN_TEXT_KEYS = [
  "nameAsPerPan", "nameAsPerAadhar", "employmentType", "employeeCategory", "fatherName", "motherName", "religion", "caste", "subCaste",
  "passportNo", "bankAccountNumber", "bankName", "bankBranch", "bankOtherDetails", "emergencyContactName",
  "emergencyContactRelation", "userUid", "maritalStatus", "spouseName", "temporaryAddress", "permanentAddress",
  "bloodGroup", "motherTongue", "pfNumber", "uanNumber", "esiNumber", "joiningLetterUrl", "appointmentLetterUrl",
];

const text = (label: string, max = 200) =>
  z.string({ error: `${label} is required.` }).trim().max(max, `${label} is too long.`);
const required = (label: string, max?: number) => text(label, max).min(1, `${label} is required.`);

/** Blank is allowed; anything typed must match. */
const optionalMatch = (label: string, regex: RegExp, message: string, clean: (v: string) => string = (v) => v) =>
  text(label).transform(clean).refine((v) => !v || regex.test(v), message).optional();

const mobile = (v: string) => normalizeStudentMobile(v);
const lower = (v: string) => v.toLowerCase();
const upper = (v: string) => v.toUpperCase();

const date = (label: string) => z.iso.date({ error: `Enter a valid ${label}.` });

/** "2" -> 2; blank / null = not given. */
const wholeNumber = (label: string, min: number, max: number) =>
  z.preprocess(
    (v) => (v === "" || v === null ? undefined : v),
    z.coerce.number({ error: `${label} must be a number.` }).min(min, `Enter a valid ${label}.`).max(max, `Enter a valid ${label}.`).optional(),
  );

/** Same day `years` later, as YYYY-MM-DD (string order = date order). */
const addYears = (iso: string, years: number) => `${Number(iso.slice(0, 4)) + years}${iso.slice(4)}`;

// looseObject: every other personal / profile field passes through untouched.
const fields = z
  .looseObject({
    // Optional: many supporting staff have no Employee ID / College Email - they sign in with their Mobile No
    // (staffLoginIdentity.ts). A value given must still be valid (and an Employee ID unique - see the routes).
    employeeId: text("Employee ID", 50).optional(),
    legalName: required("Full Name (as per SSC)"),
    collegeEmail: optionalMatch("College Email", EMAIL_REGEX, "Enter a valid College Email.", lower),
    email: optionalMatch("Personal Email", EMAIL_REGEX, "Enter a valid Personal Email.", lower),
    password: z.string({ error: "Login Password is required." }).min(8, "Login Password must be at least 8 characters.").max(128, "Login Password is too long."),
    mobileNo: required("Mobile No").transform(mobile).refine((v) => PHONE_REGEX.test(v), "Mobile No must be 10 digits, starting with 6, 7, 8 or 9."),
    additionalPhoneNumbers: z
      .array(
        z.object({
          label: text("Phone label", 50).optional(),
          number: text("Additional Number", 20).refine((v) => !v || /^\+?[\d\s-]{7,}$/.test(v), "Enter a valid additional mobile number."),
        }),
        { error: "Additional numbers must be a list." },
      )
      .max(10, "Add at most 10 additional numbers.")
      .optional(),
    staffCategory: z.enum(["TECHNICAL", "NON_TECHNICAL"], { error: "Select a staff category." }),
    // Not sent = the adder's own group (roleCategory.ts `defaultStaffGroup`).
    staffGroup: z.enum(["DEPT", "COLLEGE", "ADMIN"], { error: "Select a staff group." }).optional(),
    // Optional here: non-technical (office) staff just work under a unit or department and need no designation.
    // Technical staff still must have one - the Add route checks that for them.
    designation: text("Designation").optional(),
    // Required on Add. On Edit only a CHANGED value is checked (see parseStaffEdit), so an older record with none stays saveable.
    employeeCategory: z.enum(STAFF_EMPLOYEE_CATEGORY_VALUES, { error: STAFF_EMPLOYEE_CATEGORY_ERROR_MESSAGE }),
    otherDesignationTitle: text("Designation title").optional(),
    highestQualification: required("Highest Qualification"),
    joiningDate: date("Date of Joining"),
    department: text("Department").optional(),
    gender: required("Gender", 50),
    dateOfBirth: date("Date of Birth"),
    aadharNo: required("Aadhar No").transform((v) => v.replace(/[\s-]/g, "")).refine((v) => AADHAR_REGEX.test(v), "Aadhar No must be exactly 12 digits."),
    panNo: required("PAN No").transform(upper).refine((v) => PAN_REGEX.test(v), "PAN No must be 5 letters, 4 digits, then 1 letter (e.g. ABCDE1234F)."),
    apaarFacultyId: optionalMatch("APAAR Faculty ID", APAAR_REGEX, "APAAR Faculty ID must be exactly 12 digits."),
    ifscCode: optionalMatch("IFSC Code", IFSC_REGEX, "Enter a valid IFSC Code (e.g. SBIN0001234).", upper),
    height: optionalMatch("Height", HEIGHT_REGEX, "Enter Height as feet.inches, for example 5.7."),
    emergencyContactMobileNo: optionalMatch("Emergency Contact Mobile No", PHONE_REGEX, "Enter a valid Emergency Contact Mobile No.", mobile),
    numberOfChildren: wholeNumber("Number of Children", 0, 20),
    weightKg: wholeNumber("Weight", 20, 300),
    languagesKnown: z.array(text("Language", 50), { error: "Languages Known must be a list." }).optional(),
    differentlyAbled: z.boolean({ error: "Differently Abled must be Yes or No." }).nullable().optional(),
    permanentAddressSameAsTemporary: z.boolean({ error: "Same as temporary address must be Yes or No." }).optional(),
    supportingStaffProfile: z.record(z.string(), z.unknown(), { error: "The profile details are not valid." }).optional(),
    profilePhotoUrl: text("Photo link", 2000).optional(),
  });

/** Date rules; each applies only to a date being set now. Returns the first problem. */
function dateProblem(dob: string, joining: string, set: { dob: boolean; joining: boolean }): string | null {
  const today = istDateKey();
  if (set.dob && dob > today) return "Date of Birth cannot be in the future.";
  if (set.dob && dob < addYears(today, -100)) return "Enter a valid Date of Birth.";
  if ((set.dob || set.joining) && dob && joining && addYears(dob, 18) > joining) return "The staff member must be at least 18 years old on the Date of Joining.";
  if (set.joining && joining > addYears(today, 1)) return "Date of Joining cannot be more than a year ahead.";
  return null;
}

const schema = fields.superRefine((v, ctx) => {
  const message = dateProblem(v.dateOfBirth, v.joiningDate, { dob: true, joining: true });
  if (message) ctx.addIssue({ code: "custom", message });
});

export type NewStaffBody = z.infer<typeof schema>;

export function parseNewStaff(body: unknown): { data: NewStaffBody } | { error: string } {
  const result = schema.safeParse(body);
  return result.success ? { data: result.data } : { error: result.error.issues[0].message };
}

const editShape: Record<string, z.ZodType> = {
  ...fields.shape,
  status: z.enum(Object.keys(FACULTY_STATUS_LABELS) as [string, ...string[]], { error: "Select a valid status." }),
};

const DATE_KEYS = ["dateOfBirth", "joiningDate"];

/**
 * The same rules for an edit, applied only to the values that CHANGE: the edit forms send every field back, and an
 * older record with imperfect data must stay saveable. Returns the body with the changed values cleaned.
 */
export function parseStaffEdit<T extends object>(body: T, stored: Record<string, unknown>): { data: T } | { error: string } {
  const data: Record<string, unknown> = { ...(body as Record<string, unknown>) };
  const before = (key: string) =>
    DATE_KEYS.includes(key) ? toDateInputValue(stored[key] as never) : (stored[key] ?? "");
  const changed = new Set<string>();

  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    if (value !== null && PLAIN_TEXT_KEYS.includes(key) && typeof value !== "string") {
      return { error: "The staff details are not valid. Reload the page and try again." };
    }
    const rule = editShape[key];
    if (!rule || JSON.stringify(value ?? "") === JSON.stringify(before(key))) continue;
    const result = rule.safeParse(value);
    if (!result.success) return { error: result.error.issues[0].message };
    if (result.data !== undefined) data[key] = result.data;
    changed.add(key);
  }

  const dateOf = (key: string) => String(changed.has(key) ? data[key] : before(key));
  const problem = dateProblem(dateOf("dateOfBirth"), dateOf("joiningDate"), {
    dob: changed.has("dateOfBirth"),
    joining: changed.has("joiningDate"),
  });
  return problem ? { error: problem } : { data: data as T };
}
