"use client";

import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { sortDatedThenUndated } from "@/lib/faculty/latestFirst";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CertificateUploadField } from "@/components/shared/CertificateUploadField";
import { Trash2, ExternalLink, X, School, BookOpen, GraduationCap, Award, FlaskConical, Microscope, ClipboardCheck, AlertTriangle, type LucideIcon } from "lucide-react";
import { splitDegreeAndBranch } from "@/lib/faculty/legacyProfileFallbacks";
import { migrateDegree, migrateStaffQualifications } from "@/lib/faculty/fieldRenames";
import { degreeTypeOptions, isValidDegreeType } from "@/lib/faculty/degreeType";
import { degreeHasData, isRealYear } from "@/lib/faculty/degreeHasData";
import {
  COLLEGE_TYPE_OPTIONS, INSTITUTION_TYPE_OPTIONS, UNIVERSITY_TYPE_OPTIONS, collegeTypeLabel, institutionTypeLabel,
  institutionNameLabel, universityTypeLabel, withInstitutionType, withUniversityType,
} from "@/lib/faculty/institutionType";
import { isDiplomaCourse, diplomaBranchPlaceholder, DIPLOMA_PHARMACY_COURSE } from "@/lib/faculty/schoolCourses";
import { degreeYear } from "@/types";
import type { DegreeDetail, DegreeType, StaffQualification, PhdStatus, PhdMode } from "@/types";

const PHD_STATUS_OPTIONS: { value: PhdStatus; label: string }[] = [
  { value: "AWARDED", label: "Awarded" },
  { value: "PURSUING", label: "Pursuing" },
];
const PHD_MODE_OPTIONS: { value: PhdMode; label: string }[] = [
  { value: "FULL_TIME", label: "Full-Time" },
  { value: "PART_TIME", label: "Part-Time" },
];

// Education level a DegreeFields block represents. Graduation/Post Graduation/
// Doctoral go through the Domain -> Course cascade below; Post-Doctoral,
// Intermediate (12th) and High School (10th) don't have a "domain" in the
// same sense, so they keep a flat list (or plain text for the two school
// levels, which have no fixed course catalogue to offer).
export type DegreeLevel = "UG" | "PG" | "DOCTORAL" | "POST_DOCTORAL" | "INTERMEDIATE" | "HIGH_SCHOOL";
const DOMAIN_LEVELS: DegreeLevel[] = ["UG", "PG", "DOCTORAL", "POST_DOCTORAL"];
const FLAT_OPTIONS_BY_LEVEL: Partial<Record<DegreeLevel, string[]>> = {
  POST_DOCTORAL: ["Post-Doctoral Fellowship", "D.Sc"],
};

// The two school-level entries offer a fixed Qualification list instead of
// School's old free-text field - "Others" reveals a text box alongside it so
// a board/track not on the list can still be recorded.
const OTHER_QUALIFICATION = "Others";
const HIGH_SCHOOL_QUALIFICATION_OPTIONS = ["SSC", "CBSE", "ICSE", OTHER_QUALIFICATION];
const INTERMEDIATE_QUALIFICATION_OPTIONS = ["Intermediate", "ITI", "Diploma", DIPLOMA_PHARMACY_COURSE, OTHER_QUALIFICATION];

// Domain shown ahead of Course for Graduation/Post Graduation/Doctoral
// entries - picking a domain narrows the Course dropdown to that domain's
// catalogue (deduplicated across every college type this FMS serves:
// Engineering, Management, Arts & Science, Pharmaceutical Science, Dental Science).
export type EducationDomain = "MANAGEMENT" | "ENGINEERING" | "ARTS_SCIENCE" | "PHARMACEUTICAL_SCIENCE" | "DENTAL_SCIENCE" | "OTHERS";
export const EDUCATION_DOMAIN_LABELS: Record<EducationDomain, string> = {
  MANAGEMENT: "Management",
  ENGINEERING: "Engineering",
  ARTS_SCIENCE: "Arts and Science",
  PHARMACEUTICAL_SCIENCE: "Pharmaceutical Science",
  DENTAL_SCIENCE: "Dental Science",
  OTHERS: "Others",
};
// Split per level (UG / PG) rather than one shared list - a Masters course
// has no business showing up under UG and vice versa. "CS" was a stray dup
// of the Code/Department-code abbreviation, not a real qualification -
// dropped outright. "CA" (Chartered Accountancy) is a PG-only entry.
const COURSES_BY_DOMAIN_UG: Record<EducationDomain, string[]> = {
  ENGINEERING: [
    "B.Tech/BE", "B.Tech - M.Tech Integrated/Dual Degree", "BCA",
  ],
  MANAGEMENT: ["BBA", "BMC", "BBM", "IPM (BBA+MBA)", "BHM", "B.Com"],
  ARTS_SCIENCE: ["B.A.", "BFA", "BSW", "B.Sc.", "BCA"],
  PHARMACEUTICAL_SCIENCE: ["B.Pharm"],
  DENTAL_SCIENCE: ["BDS"],
  OTHERS: [],
};
const COURSES_BY_DOMAIN_PG: Record<EducationDomain, string[]> = {
  ENGINEERING: ["M.Tech/ME", "MS", "MCM"],
  MANAGEMENT: ["MBA", "PGDM", "MMS", "M.Com"],
  ARTS_SCIENCE: ["M.Sc.", "M.A.", "MS", "M.Ed", "M.Des.", "M.Arch.", "M.F.Tech.", "M.Plan", "MFA", "MCA"],
  PHARMACEUTICAL_SCIENCE: ["M.Pharm", "Pharm.D"],
  DENTAL_SCIENCE: ["MDS"],
  OTHERS: [],
};
// Options that USED to be in the lists above. A value saved earlier under one of them must keep showing as itself, so an
// entry's own stored course is added back to its dropdown (see DegreeFields) - display only, the stored value is never
// rewritten, and new entries do not see these.
const FORMER_COURSES_UG = [
  "BS", "B.Ed", "B.El.Ed", "B.P.Ed", "B.Des.", "B.Arch.", "B.F.Tech.", "B.Plan", "IPM",
  "B.Pharma", "Pharma. D", "BUMS", "BAMS", "BHMS", "MBBS", "BVSC", "LLB", "Diploma in Engineering",
];
const FORMER_COURSES_PG = [
  "CA", "1-Year MBA", "2-Year MBA", "Executive MBA", "M.Pharma", "MVSC", "MS/MD", "DM", "LLM", "MCA (2-Year)", "MCA (3-Year)",
];

// Shared building blocks for the NBA/AICTE-style profile forms (Teaching Faculty's
// AcademicProfileFields/ProfileFieldsView and Supporting Staff's SupportingStaffProfileFields/
// SupportingStaffProfileView) - extracted so both modules render identical section/field/
// repeating-list UI instead of maintaining two near-duplicate copies.

// No year is pre-filled: a year box starts empty and only holds what the person typed (a pre-filled "current year" used to be
// saved with the entry, indistinguishable from a real value).
export const EMPTY_DEGREE: DegreeDetail = {
  course: "", branch: "", specialization: "", institutionName: "", place: "", percentageCgpa: "",
  hallTicketNumber: "", certificateUrl: "",
};

// A record fetched from Firestore may still carry a legacy shape:
//  - the pre-rename key names (degree/universityOrInstitute/yearOfCompletion...) -
//    lifted through the shared registry (migrateDegree) so DegreeFields/DegreeView
//    work on un-migrated docs wherever they are used;
//  - the older pre-split shape (`degreeAndBranch` combined, no course/branch) -
//    auto-split here rather than in every caller.
// `doctoral` picks which year key applies (yearOfAward vs yearOfPassing); the
// other is dropped from the form value (a year already stored under the applicable key is kept as it is).
function resolveDegree(v: DegreeDetail | undefined, doctoral: boolean): DegreeDetail {
  const migrated = migrateDegree((v ?? {}) as Record<string, unknown>, doctoral) as Partial<DegreeDetail> & { degreeAndBranch?: string };
  const { degreeAndBranch, ...raw } = migrated;
  const merged: DegreeDetail = { ...EMPTY_DEGREE, ...raw };
  if (!merged.course && !merged.branch && degreeAndBranch) {
    const { course, branch } = splitDegreeAndBranch(degreeAndBranch);
    merged.course = course;
    merged.branch = branch;
  }
  if (doctoral) delete merged.yearOfPassing;
  else delete merged.yearOfAward;
  return merged;
}

// ── Editable primitives ─────────────────────────────────────────────────────

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return <div className="pt-2 pb-1 border-t"><p className="text-sm font-medium text-muted-foreground">{children}</p></div>;
}

/**
 * The required marker used by the field primitives below. Opt-in per field:
 * a caller that passes nothing renders exactly as before, so adding this
 * changed no existing form.
 */
export function RequiredMark({ required }: { required?: boolean }) {
  if (!required) return null;
  return <span className="text-destructive"> *</span>;
}

export function NumInput({ label, value, onChange, required }: { label: string; value: number | undefined; onChange: (v: number) => void; required?: boolean }) {
  return (
    <div className="space-y-2">
      <Label>{label}<RequiredMark required={required} /></Label>
      {/* Empty rather than 0 when unset, so a field nobody has filled in reads
          as blank instead of asserting a value of zero. The leading-zero
          cleanup when typing over an actual 0 lives in Input itself. */}
      <Input type="number" value={value ?? ""} onFocus={(e) => e.target.select()} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

/**
 * A number field whose value is kept as TEXT. NumInput above reports an emptied
 * box as 0, so a required count could never be "not filled in"; this one hands
 * back the raw string ("" when blank), which callers parse with their own
 * toNumberOrUndefined. Use it wherever blank and 0 must differ.
 */
export function NumField({
  label, value, onChange, required, min = 0,
}: { label: string; value: string | undefined; onChange: (v: string) => void; required?: boolean; min?: number }) {
  return (
    <div className="space-y-2">
      <Label>{label}<RequiredMark required={required} /></Label>
      <Input type="number" min={min} value={value ?? ""} onFocus={(e) => e.target.select()} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

export function DateInput({
  label, value, onChange, min, max, hint, required,
}: { label: string; value: string | undefined; onChange: (v: string) => void; min?: string; max?: string; hint?: string; required?: boolean }) {
  return (
    <div className="space-y-2">
      <Label>{label}<RequiredMark required={required} /></Label>
      {/* min/max only steer the native picker's own UI - a typed/pasted value
          outside that range still reaches onChange, so a caller enforcing an
          order (e.g. To Date >= From Date) must still re-check it there. */}
      <Input type="date" value={value ?? ""} onChange={(e) => onChange(e.target.value)} min={min} max={max} />
      {/* Helper text (e.g. "leave blank if ongoing") stays out of the label so the
          label itself always equals the stored field's name. */}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function MonthInput({ label, value, onChange, required }: { label: string; value: string | undefined; onChange: (v: string) => void; required?: boolean }) {
  return (
    <div className="space-y-2">
      <Label>{label}<RequiredMark required={required} /></Label>
      {/* "YYYY-MM" - the native month picker, no day component. */}
      <Input type="month" value={value ?? ""} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

// `type` is passed through for the one case that needs it: "tel", which makes
// Input enforce the 10-digit phone rule (see components/ui/input.tsx). Left
// undefined everywhere else, so every other field stays a plain text box.
export function TextInput({ label, value, onChange, placeholder, required, type }: { label: string; value: string | undefined; onChange: (v: string) => void; placeholder?: string; required?: boolean; type?: string }) {
  return (
    <div className="space-y-2">
      <Label>{label}<RequiredMark required={required} /></Label>
      <Input type={type} value={value ?? ""} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </div>
  );
}

// Changing Course drops the Degree unless it is still valid for the new Course, so a
// stale Degree never lingers on an entry whose Course no longer asks for one. The key is
// removed rather than set to undefined - Firestore rejects undefined field values.
// Drops one optional key (never sets it to undefined - see withCourse): the way a Select
// that was picked, even by mistake, goes back to blank.
function omitKey<T extends object, K extends keyof T>(o: T, key: K): Omit<T, K> {
  const { [key]: _removed, ...rest } = o;
  void _removed;
  return rest;
}

// The year boxes report 0 when they are cleared. That means "no year": the key is removed from the entry (so it is saved
// without it), never stored as 0. Any other value is stored as typed.
function withYear(v: DegreeDetail, key: "yearOfPassing" | "yearOfAward" | "yearOfRegistration", x: number): DegreeDetail {
  if (x) return { ...v, [key]: x };
  const rest = { ...v };
  delete rest[key];
  return rest;
}

function withCourse(v: DegreeDetail, course: string): DegreeDetail {
  const { degreeType, ...rest } = v;
  return { ...rest, course, ...(isValidDegreeType(course, degreeType) ? { degreeType } : {}) };
}

// Every education block (Secondary, Intermediate / Diploma / ITI, UG, PG, Ph.D., Post-Doctoral, qualifying exams) is one
// QualCard: a softly tinted card with a header band (icon chip + title) and white fields. The colours, contrast and field
// states live in one place - the `.qual-card` block in globals.css - keyed by `data-level`.
export type QualCardLevel = DegreeLevel | "EXAM";
const QUAL_CARD_ICON: Record<QualCardLevel, LucideIcon> = {
  HIGH_SCHOOL: School,
  INTERMEDIATE: BookOpen,
  UG: GraduationCap,
  PG: Award,
  DOCTORAL: FlaskConical,
  POST_DOCTORAL: Microscope,
  EXAM: ClipboardCheck,
};

export function QualCard({ level, label, view = false, bodyClassName = "space-y-3", children }: {
  level?: QualCardLevel; label: string; view?: boolean; bodyClassName?: string; children: React.ReactNode;
}) {
  const Icon = level ? QUAL_CARD_ICON[level] : GraduationCap;
  return (
    <section className={`qual-card${view ? " qual-card--view" : ""}`} data-level={level ?? "NEUTRAL"}>
      <header className="qual-card__head">
        <span className="qual-card__chip"><Icon className="h-4 w-4" aria-hidden="true" /></span>
        <h3 className="qual-card__title">{label}</h3>
      </header>
      <div className={`qual-card__body ${bodyClassName}`}>{children}</div>
    </section>
  );
}

export function DegreeFields({
  label, level, value, onChange,
}: {
  label: string; level: DegreeLevel; value: DegreeDetail | undefined; onChange: (v: DegreeDetail) => void;
}) {
  const v = resolveDegree(value, level === "DOCTORAL" || level === "POST_DOCTORAL");
  const hasDomain = DOMAIN_LEVELS.includes(level);
  const domain = v.domain as EducationDomain | undefined;
  // "Others" is a sentinel in v.domain itself (same pattern as Course's own
  // "Other" below) until the user types the real domain name - a legacy
  // value that matches none of the fixed domains also falls into this so it
  // surfaces for correction rather than silently hiding behind an unselected
  // dropdown.
  const domainIsOther = !!domain && !(domain in EDUCATION_DOMAIN_LABELS);
  const currentCourseOptions = hasDomain
    ? (domain ? ((level === "PG" ? COURSES_BY_DOMAIN_PG : COURSES_BY_DOMAIN_UG)[domain] ?? []) : [])
    : (FLAT_OPTIONS_BY_LEVEL[level] ?? []);
  // An entry saved under an option that has since left the list keeps it selectable (and shown as itself).
  const formerCourses = level === "PG" ? FORMER_COURSES_PG : level === "UG" ? FORMER_COURSES_UG : [];
  const courseOptions = v.course && !currentCourseOptions.includes(v.course) && formerCourses.includes(v.course)
    ? [...currentCourseOptions, v.course]
    : currentCourseOptions;
  const courseIsOther = !!v.course && !courseOptions.includes(v.course);
  // Intermediate (12th) and High School (10th) have no fixed course
  // catalogue to offer - just let the qualification name be typed directly.
  const isSchoolLevel = level === "INTERMEDIATE" || level === "HIGH_SCHOOL";
  const isIntermediate = level === "INTERMEDIATE";
  // School entries name the place by what it is: a School at Secondary level, a College at Intermediate / Diploma / ITI.
  const institutionLabel = level === "HIGH_SCHOOL" ? "School Name" : isIntermediate ? "College Name" : "Institution Name";
  // Doctoral entries have no Course catalogue of their own (that's what the
  // UG/PG Course dropdowns are for) - they take a free-text Specialization
  // instead, and skip Branch/Percentage-CGPA which don't apply to a PhD.
  const isDoctoral = level === "DOCTORAL";
  const isPostDoc = level === "POST_DOCTORAL";
  const isDoctoralOrPostDoc = level === "DOCTORAL" || level === "POST_DOCTORAL";
  const isUgOrPg = level === "UG" || level === "PG";
  // UG, PG, Ph.D. and Post-Doctoral ask which kind of institution it was, and end with Additional Information.
  const hasInstitutionType = isUgOrPg || isDoctoralOrPostDoc;
  // Records saved before Specialization existed have this in Branch instead -
  // fall back to it (same legacy-migration idea as resolveDegree's
  // degreeAndBranch handling above) so existing PhD entries don't appear to
  // have silently lost their data the moment this field was added.
  const doctoralSpecialization = v.specialization || (isDoctoral ? v.branch : "");
  // The fixed Course list for whichever school-level entry this is -
  // "Others" is a sentinel value in v.course itself (same pattern as the
  // Course dropdown's own "Other" below) until the user types a custom one,
  // so a legacy free-typed value that matches none of these options also
  // falls into it, surfacing the existing text in the box for correction
  // rather than silently hiding it behind an unselected dropdown.
  const schoolQualificationOptions = level === "HIGH_SCHOOL" ? HIGH_SCHOOL_QUALIFICATION_OPTIONS : INTERMEDIATE_QUALIFICATION_OPTIONS;
  const schoolQualificationIsOther = v.course === OTHER_QUALIFICATION || (!!v.course && !schoolQualificationOptions.includes(v.course));

  return (
    <QualCard level={level} label={label}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {isDoctoralOrPostDoc && (
          <>
            <div className="space-y-2">
              <Label>Status</Label>
              <Select value={v.status ?? ""} onValueChange={(x) => onChange({ ...v, status: x as PhdStatus })}>
                <SelectTrigger onClear={v.status ? () => onChange(omitKey(v, "status")) : undefined}><SelectValue placeholder="Select status" /></SelectTrigger>
                <SelectContent>
                  {PHD_STATUS_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Mode</Label>
              <Select value={v.mode ?? ""} onValueChange={(x) => onChange({ ...v, mode: x as PhdMode })}>
                <SelectTrigger onClear={v.mode ? () => onChange(omitKey(v, "mode")) : undefined}><SelectValue placeholder="Select mode" /></SelectTrigger>
                <SelectContent>
                  {PHD_MODE_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </>
        )}
        {hasDomain && (
          <div className="space-y-2">
            <Label>Field of Study</Label>
            <Select
              value={domainIsOther ? "OTHERS" : (domain ?? "")}
              onValueChange={(x) => onChange({ ...withCourse(v, ""), domain: x })}
            >
              <SelectTrigger onClear={domain ? () => onChange(omitKey(withCourse(v, ""), "domain")) : undefined}><SelectValue placeholder="Select field of study" /></SelectTrigger>
              <SelectContent>
                {Object.entries(EDUCATION_DOMAIN_LABELS).map(([k, lbl]) => <SelectItem key={k} value={k}>{lbl}</SelectItem>)}
              </SelectContent>
            </Select>
            {(domain === "OTHERS" || domainIsOther) && (
              <Input
                value={domain === "OTHERS" ? "" : domain}
                onChange={(e) => onChange({ ...v, domain: e.target.value || "OTHERS" })}
                placeholder="Specify field of study"
              />
            )}
          </div>
        )}
        {isSchoolLevel ? (
          <div className="space-y-2">
            <Label>Course</Label>
            <Select
              value={schoolQualificationIsOther ? OTHER_QUALIFICATION : v.course}
              onValueChange={(x) => onChange({ ...v, course: x })}
            >
              <SelectTrigger onClear={v.course ? () => onChange({ ...v, course: "" }) : undefined}><SelectValue placeholder="Select course" /></SelectTrigger>
              <SelectContent>
                {schoolQualificationOptions.map((opt) => <SelectItem key={opt} value={opt}>{opt}</SelectItem>)}
              </SelectContent>
            </Select>
            {schoolQualificationIsOther && (
              <Input
                value={v.course === OTHER_QUALIFICATION ? "" : v.course}
                onChange={(e) => onChange({ ...v, course: e.target.value || OTHER_QUALIFICATION })}
                placeholder="Specify"
              />
            )}
          </div>
        ) : isDoctoralOrPostDoc ? (
          <TextInput label="Specialization" value={doctoralSpecialization} onChange={(x) => onChange({ ...v, specialization: x })} placeholder="Machine Learning" />
        ) : (
          <div className="space-y-2">
            {/* UG/PG: the stored key is still `course`; only the wording changed (Course -> Degree). */}
            <Label>{isUgOrPg ? "Degree" : "Course"}</Label>
            <Select
              value={courseIsOther ? "Other" : v.course}
              onValueChange={(x) => onChange(withCourse(v, x))}
              disabled={hasDomain && !domain}
            >
              <SelectTrigger onClear={v.course ? () => onChange(withCourse(v, "")) : undefined}><SelectValue placeholder={hasDomain && !domain ? "Select field of study first" : isUgOrPg ? "Select degree" : "Select course"} /></SelectTrigger>
              <SelectContent>
                {courseOptions.map((opt) => <SelectItem key={opt} value={opt}>{opt}</SelectItem>)}
                <SelectItem value="Other">Other</SelectItem>
              </SelectContent>
            </Select>
            {courseIsOther && (
              <Input
                value={v.course === "Other" ? "" : v.course}
                onChange={(e) => onChange(withCourse(v, e.target.value || "Other"))}
                placeholder="Specify"
              />
            )}
          </div>
        )}
        {isUgOrPg && degreeTypeOptions(v.course).length > 0 && (
          <div className="space-y-2">
            <Label>Select type of degree<RequiredMark required /></Label>
            <Select value={v.degreeType ?? ""} onValueChange={(x) => onChange({ ...v, degreeType: x as DegreeType })}>
              <SelectTrigger><SelectValue placeholder="Select type of degree" /></SelectTrigger>
              <SelectContent>
                {degreeTypeOptions(v.course).map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
        {/* Intermediate / Diploma / ITI: one optional free-text field right after Course, chosen by the Course. Values
            typed under another course stay stored (never cleared), they are just not asked for here. */}
        {isIntermediate && v.course === "Intermediate" && (
          <TextInput label="Subject" value={v.subject} onChange={(x) => onChange({ ...v, subject: x })} placeholder="M.P.C, Bi.P.C" />
        )}
        {isIntermediate && isDiplomaCourse(v.course) && (
          <TextInput label="Branch" value={v.branch} onChange={(x) => onChange({ ...v, branch: x })} placeholder={diplomaBranchPlaceholder(v.course)} />
        )}
        {isIntermediate && v.course === "ITI" && (
          <TextInput label="Trade" value={v.trade} onChange={(x) => onChange({ ...v, trade: x })} placeholder="Fitter, Electrician, Mechanic" />
        )}
        {/* Board sits second, right after Course - School/Intermediate
            only, no fixed catalogue, so no equivalent for UG/PG/Doctoral. */}
        {isSchoolLevel && (
          <TextInput label="Board" value={v.board} onChange={(x) => onChange({ ...v, board: x })} placeholder="State Board" />
        )}
        {!isSchoolLevel && !isDoctoralOrPostDoc && (
          <TextInput label={isUgOrPg ? "Course/Branch" : "Branch"} value={v.branch} onChange={(x) => onChange({ ...v, branch: x })} placeholder={level === "PG" && v.course === "MCA" ? "e.g. Computer Application" : "e.g. CSE"} />
        )}
        {/* UG/PG only: free-text Specialization right after Course/Branch (stored as `specialization`, the same key
            Ph.D. already uses). */}
        {isUgOrPg && !(level === "UG" && domain === "DENTAL_SCIENCE") && (
          <TextInput label="Specialization" value={v.specialization} onChange={(x) => onChange({ ...v, specialization: x })} placeholder="Power Electronics & Drives" />
        )}
        {hasInstitutionType ? (
          <>
            <div className="space-y-2">
              <Label>Institution Type</Label>
              <Select
                value={v.institutionType ?? ""}
                onValueChange={(x) => onChange(withInstitutionType(v, x as DegreeDetail["institutionType"]))}
              >
                <SelectTrigger onClear={v.institutionType ? () => onChange(omitKey(withInstitutionType(v, undefined), "institutionType")) : undefined}><SelectValue placeholder="Select type" /></SelectTrigger>
                <SelectContent>
                  {INSTITUTION_TYPE_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {/* Affiliated College -> College Type. University -> University Type (+ a free-text box for "Others").
                All optional; a record saved before these existed simply shows them blank. */}
            {v.institutionType === "INSTITUTE" && (
              <div className="space-y-2">
                <Label>College Type</Label>
                <Select value={v.collegeType ?? ""} onValueChange={(x) => onChange({ ...v, collegeType: x as DegreeDetail["collegeType"] })}>
                  <SelectTrigger onClear={v.collegeType ? () => onChange(omitKey(v, "collegeType")) : undefined}><SelectValue placeholder="Select college type" /></SelectTrigger>
                  <SelectContent>
                    {COLLEGE_TYPE_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
            {v.institutionType === "UNIVERSITY" && (
              <div className="space-y-2">
                <Label>University Type</Label>
                <Select value={v.universityType ?? ""} onValueChange={(x) => onChange(withUniversityType(v, x as NonNullable<DegreeDetail["universityType"]>))}>
                  <SelectTrigger onClear={v.universityType ? () => onChange(omitKey(omitKey(v, "universityType"), "universityTypeOther")) : undefined}><SelectValue placeholder="Select university type" /></SelectTrigger>
                  <SelectContent>
                    {UNIVERSITY_TYPE_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                  </SelectContent>
                </Select>
                {v.universityType === "OTHERS" && (
                  <Input
                    value={v.universityTypeOther ?? ""}
                    onChange={(e) => onChange({ ...v, universityTypeOther: e.target.value })}
                    placeholder="Specify university type"
                  />
                )}
              </div>
            )}
            <TextInput
              label={institutionNameLabel(v.institutionType)}
              value={v.institutionName}
              onChange={(x) => onChange({ ...v, institutionName: x })}
            />
            {/* Only when Affiliated College is picked - such a college is affiliated to a University, which a plain
                University entry has no separate concept of. */}
            {v.institutionType === "INSTITUTE" && (
              <TextInput
                label="Affiliated University"
                value={v.affiliatedUniversity}
                onChange={(x) => onChange({ ...v, affiliatedUniversity: x })}
                placeholder="Affiliating university"
              />
            )}
          </>
        ) : (
          <TextInput
            label={institutionLabel}
            value={v.institutionName}
            onChange={(x) => onChange({ ...v, institutionName: x })}
          />
        )}
        {/* Ph.D. and Post-Doctoral - the department the work was done in, then the thesis title; both sit directly
            before Place. A Post-Doctoral entry saved before this field existed kept its department under `branch`;
            it is shown here until it is saved again (the stored branch is never removed). */}
        {isDoctoralOrPostDoc && (
          <>
            <TextInput label="Name of the Department" value={isPostDoc ? (v.departmentName || v.branch || "") : v.departmentName} onChange={(x) => onChange({ ...v, departmentName: x })} placeholder="Computer Science and Engineering" />
            <TextInput label={isPostDoc ? "Title of the Postdoc Thesis" : "Title of the Ph.D Thesis"} value={v.thesisTitle} onChange={(x) => onChange({ ...v, thesisTitle: x })} placeholder={isPostDoc ? "e.g. Advanced Materials for Energy Storage" : "e.g. Deep Learning Approaches for Image Segmentation"} />
          </>
        )}
        <TextInput label="Place" value={v.place} onChange={(x) => onChange({ ...v, place: x })} placeholder="Bhimavaram" />
        <TextInput label="Percentage / CGPA" value={v.percentageCgpa} onChange={(x) => onChange({ ...v, percentageCgpa: x })} />
        {/* Registration precedes the award/pass date - Doctoral/Post-Doctoral
            only, where the two can be years apart. */}
        {isDoctoralOrPostDoc && (
          <NumInput label="Year of Registration" value={v.yearOfRegistration} onChange={(x) => onChange(withYear(v, "yearOfRegistration", x))} />
        )}
        {isDoctoralOrPostDoc ? (
          // Which of the two shows depends on this entry's own Status above -
          // not yet awarded means no year yet, but a guide/supervisor instead.
          v.status === "AWARDED" ? (
            <div className="space-y-1.5">
              <NumInput label="Year of Award" value={v.yearOfAward} onChange={(x) => onChange(withYear(v, "yearOfAward", x))} />
              {/* A reminder only - saving is never blocked. */}
              {!isRealYear(v.yearOfAward) && (
                <p role="status" className="flex items-start gap-1.5 text-xs font-medium text-amber-800">
                  <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Status is Awarded, but the Year of Award is empty. Enter it.
                </p>
              )}
            </div>
          ) : v.status === "PURSUING" ? (
            <TextInput label="Name of the Guide / Supervisor" value={v.nameOfTheGuideSupervisor} onChange={(x) => onChange({ ...v, nameOfTheGuideSupervisor: x })} />
          ) : null
        ) : (
          <NumInput label="Year of Passing" value={v.yearOfPassing} onChange={(x) => onChange(withYear(v, "yearOfPassing", x))} />
        )}
        <TextInput label="Hall Ticket Number" value={v.hallTicketNumber} onChange={(x) => onChange({ ...v, hallTicketNumber: x })} />
        {/* Optional free text, stored as `additionalInformation`; never required. */}
        {hasInstitutionType && (
          <div className="space-y-2 sm:col-span-2">
            <Label>Additional Information (if any)</Label>
            <Textarea rows={2} value={v.additionalInformation ?? ""} onChange={(e) => onChange({ ...v, additionalInformation: e.target.value })} />
          </div>
        )}
      </div>
      <CertificateUploadField
        label="Certificate"
        value={v.certificateUrl}
        onUploaded={(url) => onChange({ ...v, certificateUrl: url })}
        onRemoved={() => onChange({ ...v, certificateUrl: "" })}
      />
    </QualCard>
  );
}

// A list of DegreeFields blocks with Add More / remove - for qualification
// levels a person can hold more than one of (e.g. two Master's degrees or
// two doctorates). Each entry is a full DegreeDetail, same shape as the
// single-block DegreeFields above.
export function DegreeFieldsList({ label, level, items, onChange }: {
  label: string; level: DegreeLevel; items: DegreeDetail[] | undefined; onChange: (v: DegreeDetail[]) => void;
}) {
  const list = items ?? [];
  return (
    <div className="space-y-3">
      {list.map((item, i) => (
        <div key={i} className="relative scroll-mt-24" data-repeat-row={i}>
          <DegreeFields
            label={`${label} ${i + 2}`}
            level={level}
            value={item}
            onChange={(v) => { const next = [...list]; next[i] = v; onChange(next); }}
          />
          <Button
            type="button" variant="ghost" size="sm"
            className="absolute right-2 top-2 h-7 w-7 p-0 text-destructive hover:text-destructive"
            onClick={() => onChange(list.filter((_, idx) => idx !== i))}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" onClick={(e) => {
        const group = e?.currentTarget?.parentElement;
        onChange([...list, { ...EMPTY_DEGREE }]);
        // The new block lands above this button, possibly off screen: once React has drawn it, bring it into view.
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(() => {
            const rows = group?.querySelectorAll<HTMLElement>(":scope > [data-repeat-row]");
            rows?.[rows.length - 1]?.scrollIntoView({ behavior: "smooth", block: "center" });
          });
        }
      }}>
        Add another {label}
      </Button>
    </div>
  );
}

// "Add More" lives at the top of a list but the new row lands at its bottom - on a long list that is off screen and the
// person had to scroll down to find it. After an add (and only then: not on load, not on delete) this brings the new
// row to the middle of the screen and puts the cursor in its first text box. `rowsSelector` finds the group's own rows
// (never a nested group's).
function useRevealNewRow(count: number, rowsSelector: string, newestFirst = false) {
  const containerRef = useRef<HTMLDivElement>(null);
  const added = useRef(false);
  useEffect(() => {
    if (!added.current) return;
    added.current = false;
    if (newestFirst) return; // the new row opens at the top, beside the button: nothing to scroll to
    const rows = containerRef.current?.querySelectorAll<HTMLElement>(rowsSelector);
    const row = rows && rows.length > 0 ? rows[newestFirst ? 0 : rows.length - 1] : null;
    if (!row) return;
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    row.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
    row.querySelector<HTMLElement>("input:not([type=hidden]):not([type=file]):not([type=checkbox]):not([disabled]), textarea:not([disabled])")?.focus({ preventScroll: true });
  }, [count, rowsSelector, newestFirst]);
  return { containerRef, markAdded: () => { added.current = true; } };
}

export function RepeatingGroup<T>({
  title, items, empty, onChange, renderRow, addLabel = "Add More", required, newestFirst = false, sortKey,
}: {
  title: string;
  /** A new row opens at the top of the list instead of the bottom (Professional Development & Certifications). */
  newestFirst?: boolean;
  /** With newestFirst: a date key ("" = none). When focus leaves the list it is put in date order, undated records last. */
  sortKey?: (item: T) => string;
  /** At least one row is required - marks the title like a required field. */
  required?: boolean;
  items: T[] | undefined;
  // A plain object is reused as-is for every new row (existing behavior).
  // Pass a function instead when each new row needs its own unique value
  // (e.g. a fresh id) rather than sharing one object reference - see the
  // FDP/Workshop/MOOC training-entries list, whose rows need a stable id
  // for cross-profile co-conductor sync.
  empty: T | (() => T);
  onChange: (next: T[]) => void;
  renderRow: (item: T, update: (patch: Partial<T>) => void) => React.ReactNode;
  addLabel?: string;
}) {
  const list = items ?? [];
  const { containerRef, markAdded } = useRevealNewRow(list.length, ":scope > [data-repeat-row]", newestFirst);
  function add() {
    markAdded();
    const row = typeof empty === "function" ? (empty as () => T)() : empty;
    onChange(newestFirst ? [row, ...list] : [...list, row]);
  }
  return (
    <div className="space-y-3 rounded-lg border p-3" ref={containerRef} data-repeat-group={title} onBlur={newestFirst && sortKey ? (e) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      const sorted = sortDatedThenUndated(list, sortKey);
      if (sorted.some((x, i) => x !== list[i])) onChange(sorted);
    } : undefined}>
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
          {title}{list.length > 0 && <span className="ml-1.5 normal-case tracking-normal font-normal">({list.length})</span>}<RequiredMark required={required} />
        </p>
        <Button type="button" variant="outline" size="sm" onClick={add}>
          {addLabel}
        </Button>
      </div>
      {list.length === 0 && <p className="text-xs text-muted-foreground">None added yet.</p>}
      {list.map((item, i) => (
        <div key={i} data-repeat-row={i} className="flex items-start gap-2 rounded-md bg-muted/30 p-3 scroll-mt-24">
          <div className="flex-1 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <p className="sm:col-span-2 text-xs font-semibold text-muted-foreground">#{i + 1}</p>
            {renderRow(item, (patch) => {
              const next = [...list];
              next[i] = { ...next[i], ...patch };
              onChange(next);
            })}
          </div>
          <Button type="button" variant="ghost" size="sm" aria-label={`Remove #${i + 1}`} onClick={() => onChange(list.filter((_, idx) => idx !== i))}>
            <Trash2 className="h-3.5 w-3.5 text-destructive" />
          </Button>
        </div>
      ))}
      {/* A long list: the Add button is a long way up, so offer it again under the last row. */}
      {list.length >= 3 && (
        <Button type="button" variant="outline" size="sm" onClick={add}>
          {addLabel}
        </Button>
      )}
    </div>
  );
}

// A repeating list edited as an actual table (Sl. No. + one column per
// field) rather than RepeatingGroup's stacked cards - used wherever the
// source spec calls for a literal table (e.g. Equipment Procured / Papers
// Published / Patents under Research & Innovation's Seed Funding and
// Sponsored Research Projects tabs).
export function TableRepeatingGroup<T>({
  title, items, empty, onChange, addLabel = "Add Row", columns, required,
}: {
  title: string;
  /** At least one row is required - marks the title like a required field. */
  required?: boolean;
  items: T[];
  empty: T;
  onChange: (next: T[]) => void;
  addLabel?: string;
  columns: { header: string; render: (item: T, update: (patch: Partial<T>) => void) => React.ReactNode }[];
}) {
  const { containerRef, markAdded } = useRevealNewRow(items.length, "tbody > tr[data-repeat-row]");
  return (
    <div className="space-y-2 rounded-lg border p-3" ref={containerRef} data-repeat-group={title}>
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{title}<RequiredMark required={required} /></p>
        <Button type="button" variant="outline" size="sm" onClick={() => { markAdded(); onChange([...items, empty]); }}>
          {addLabel}
        </Button>
      </div>
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">None added yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b">
                <th className="text-left font-medium text-muted-foreground p-1.5 w-10">Sl. No.</th>
                {columns.map((c) => (
                  <th key={c.header} className="text-left font-medium text-muted-foreground p-1.5 min-w-[140px]">{c.header}</th>
                ))}
                <th className="p-1.5 w-8" />
              </tr>
            </thead>
            <tbody>
              {items.map((item, i) => (
                <tr key={i} data-repeat-row={i} className="border-b last:border-0 scroll-mt-24">
                  <td className="p-1.5 align-top text-muted-foreground">{i + 1}</td>
                  {columns.map((c) => (
                    <td key={c.header} className="p-1.5 align-top">
                      {c.render(item, (patch) => {
                        const next = [...items];
                        next[i] = { ...next[i], ...patch };
                        onChange(next);
                      })}
                    </td>
                  ))}
                  <td className="p-1.5 align-top">
                    <Button type="button" variant="ghost" size="sm" onClick={() => onChange(items.filter((_, idx) => idx !== i))}>
                      <Trash2 className="h-3.5 w-3.5 text-destructive" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// Shared by Supporting Staff (every college type) and Faculty at School-type
// colleges (see College.type, src/lib/designations/config.ts) - a repeating
// list of {level, course/institution/year/certificate} entries, standing in
// for the fixed UG/PG/PhD DegreeFields slots when the qualification
// vocabulary doesn't fit that shape (e.g. SSC/Intermediate/Degree/PG/BEd-
// DEd-MEd/APTET/CTET/Pandit Training Certificate for school teachers).
// `levelOptions` drives the Level dropdown; a value outside that list (e.g.
// from data entered before the option list changed) still displays/edits via
// the "Other" free-text fallback, same pattern as DegreeFields' Course field.
export function QualificationsFields({
  items: rawItems, levelOptions, onChange, title = "Educational Qualifications",
}: {
  items: StaffQualification[] | undefined;
  levelOptions: string[];
  onChange: (next: StaffQualification[]) => void;
  title?: string;
}) {
  // Lift legacy key names (degree/yearOfCompletion/...) so the form shows
  // un-migrated data and onChange always emits the new shape.
  const items = migrateStaffQualifications(rawItems) as StaffQualification[] | undefined;
  const empty: StaffQualification = {
    level: "", course: "", branch: "", institutionName: "", place: "", percentageCgpa: "",
    hallTicketNumber: "", certificateUrl: "",
  };
  return (
    <RepeatingGroup
      title={title}
      items={items}
      empty={empty}
      onChange={onChange}
      renderRow={(item, update) => {
        const levelIsOther = !!item.level && !levelOptions.includes(item.level);
        return (
          <>
            <div className="space-y-2">
              <Label>Level</Label>
              <Select value={levelIsOther ? "Other" : item.level} onValueChange={(v) => update({ level: v })}>
                <SelectTrigger><SelectValue placeholder="Select level" /></SelectTrigger>
                <SelectContent>
                  {levelOptions.map((opt) => <SelectItem key={opt} value={opt}>{opt}</SelectItem>)}
                  <SelectItem value="Other">Other</SelectItem>
                </SelectContent>
              </Select>
              {levelIsOther && (
                <Input
                  value={item.level === "Other" ? "" : item.level}
                  onChange={(e) => update({ level: e.target.value || "Other" })}
                  placeholder="Specify"
                />
              )}
            </div>
            <TextInput label="Course" value={item.course} onChange={(v) => update({ course: v })} />
            <TextInput label="Institution Name" value={item.institutionName} onChange={(v) => update({ institutionName: v })} />
            <TextInput label="Place" value={item.place} onChange={(v) => update({ place: v })} placeholder="Bhimavaram" />
            <TextInput label="Percentage / CGPA" value={item.percentageCgpa} onChange={(v) => update({ percentageCgpa: v })} />
            <NumInput label="Year of Passing" value={item.yearOfPassing} onChange={(v) => update({ yearOfPassing: v || undefined })} />
            <TextInput label="Hall Ticket Number" value={item.hallTicketNumber} onChange={(v) => update({ hallTicketNumber: v })} />
            <div className="sm:col-span-2">
              <CertificateUploadField
                label="Certificate"
                value={item.certificateUrl}
                onUploaded={(url) => update({ certificateUrl: url })}
                onRemoved={() => update({ certificateUrl: "" })}
              />
            </div>
          </>
        );
      }}
    />
  );
}

export function QualificationsView({
  items, title = "Educational Qualifications", hideEmpty = false,
}: {
  items: StaffQualification[] | undefined;
  title?: string;
  // Faculty (School-type colleges) opts into this - it drops the "None
  // recorded." message and the whole section when the list is empty, and
  // renders each entry's fields with OptionalField instead of Field.
  // Supporting Staff doesn't pass it, so its display is unchanged.
  hideEmpty?: boolean;
}) {
  const list = (migrateStaffQualifications(items) as StaffQualification[] | undefined) ?? [];
  const FieldComp = hideEmpty ? OptionalField : Field;
  if (hideEmpty && list.length === 0) return null;
  return (
    <div className="space-y-2">
      <SubLabel>{title}</SubLabel>
      {list.length === 0 ? <p className="text-xs text-muted-foreground">None recorded.</p> : (
        list.map((item, i) => (
          <div key={i} className="rounded-md border bg-muted/20 shadow-sm p-2 grid grid-cols-2 sm:grid-cols-3 gap-2">
            <FieldComp label="Level" value={item.level} />
            <FieldComp label="Course" value={item.course} />
            <FieldComp label="Institution Name" value={item.institutionName} />
            <FieldComp label="Place" value={item.place} />
            <FieldComp label="Percentage / CGPA" value={item.percentageCgpa} />
            <FieldComp label="Year of Passing" value={item.yearOfPassing} />
            <FieldComp label="Hall Ticket Number" value={item.hallTicketNumber} />
            {item.certificateUrl && (
              <div className="col-span-2 sm:col-span-3"><DocLink url={item.certificateUrl} label="View Certificate" /></div>
            )}
          </div>
        ))
      )}
    </div>
  );
}

// Checkbox group for a fixed enum of options (e.g. responsibilities, professional bodies).
export function CheckboxGroup<T extends string>({
  title, options, selected, onChange, required,
}: {
  title: string;
  required?: boolean;
  options: { value: T; label: string }[];
  selected: T[] | undefined;
  onChange: (next: T[]) => void;
}) {
  const list = selected ?? [];
  function toggle(value: T, checked: boolean) {
    onChange(checked ? [...list, value] : list.filter((v) => v !== value));
  }
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{title}<RequiredMark required={required} /></p>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {options.map((opt) => (
          <label key={opt.value} className="flex items-center gap-1.5 text-sm">
            <Checkbox checked={list.includes(opt.value)} onCheckedChange={(c) => toggle(opt.value, !!c)} />
            {opt.label}
          </label>
        ))}
      </div>
    </div>
  );
}

// Free-form list of strings (e.g. programming languages, operating systems) - type a
// value, press Enter or click Add, remove via the chip's x.
export function StringListInput({ label, values, onChange, placeholder }: {
  label: string; values: string[] | undefined; onChange: (next: string[]) => void; placeholder?: string;
}) {
  const [draft, setDraft] = useState("");
  const list = values ?? [];
  function add() {
    const v = draft.trim();
    if (v && !list.includes(v)) onChange([...list, v]);
    setDraft("");
  }
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <div className="flex gap-2">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
          placeholder={placeholder}
        />
        <Button type="button" variant="outline" onClick={add}>Add</Button>
      </div>
      {list.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {list.map((v) => (
            <span key={v} className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs">
              {v}
              <button type="button" onClick={() => onChange(list.filter((x) => x !== v))} className="hover:text-destructive">
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Read-only primitives ────────────────────────────────────────────────────

// `hideHeader` drops the numbered title row only (a per-module page already names the module in its own page
// title); the content is rendered exactly as before. Off by default.
export function Section({ number, title, children, hideHeader = false }: { number: number; title: string; children: React.ReactNode; hideHeader?: boolean }) {
  return (
    <div className={hideHeader ? "space-y-3" : "space-y-3 pt-5 border-t first:border-t-0 first:pt-0"}>
      {!hideHeader && (
        <div className="flex items-center gap-2.5">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">
            {number}
          </span>
          <p className="text-sm font-semibold">{title}</p>
        </div>
      )}
      {children}
    </div>
  );
}

export function SubLabel({ children }: { children: React.ReactNode }) {
  return <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{children}</p>;
}

export function Field({ label, value }: { label: string; value: string | number | undefined | null }) {
  return (
    // min-w-0 + break-words: a grid cell may shrink below its longest word and long values (emails, "Engineering",
    // certificate numbers) wrap inside the cell instead of spilling over the next column.
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground break-words">{label}</p>
      <p className="text-sm font-medium break-words">{value === undefined || value === null || value === "" ? "-" : value}</p>
    </div>
  );
}

/** True for an actually-entered value - 0 and false count; "", null, undefined don't. */
export function hasValue(v: unknown): boolean {
  return v !== undefined && v !== null && v !== "";
}

/** True when at least one of `vs` is an actually-entered value (see hasValue). */
export function hasAnyValue(...vs: unknown[]): boolean {
  return vs.some(hasValue);
}

/**
 * Faculty Details' non-Research tabs (Personal/Qualification/Experience/
 * Professional Development/Financial/Others) render nothing at all for a
 * field that was never entered or doesn't apply to what's saved, instead of
 * a "label: -" placeholder row. A separate component from `Field` (left
 * exactly as it was) so nothing that already renders with `Field` - Research
 * & Innovation, Supporting Staff - changes its own display.
 */
export function OptionalField({ label, value }: { label: string; value: string | number | undefined | null }) {
  if (!hasValue(value)) return null;
  return <Field label={label} value={value} />;
}

const PHD_STATUS_VIEW_LABELS: Record<PhdStatus, string> = { AWARDED: "Awarded", PURSUING: "Pursuing" };
const PHD_MODE_VIEW_LABELS: Record<PhdMode, string> = { FULL_TIME: "Full-Time", PART_TIME: "Part-Time" };

/**
 * True when this qualification entry has anything the view would show - see
 * degreeHasData. Checked on the RAW stored value, before resolveDegree fills in
 * EMPTY_DEGREE's placeholders (a blank Year of Passing/Award defaults to the
 * current calendar year for the edit form, which must never be read back as
 * "this entry has data"), and a cleared year (stored as 0) counts as blank.
 */
export function hasDegreeData(degree: DegreeDetail | undefined, level?: DegreeLevel): boolean {
  return degreeHasData(degree, level);
}

export function DegreeView({
  label, degree: degreeInput, level,
}: { label: string; degree: DegreeDetail | undefined; level?: DegreeLevel }) {
  // Nothing was ever entered for this qualification level - don't render an
  // empty card just because the slot exists in the schema.
  if (!hasDegreeData(degreeInput, level)) return null;
  const degree = resolveDegree(degreeInput, level === "DOCTORAL" || level === "POST_DOCTORAL");
  const isDoctoral = level === "DOCTORAL";
  const isPostDoc = level === "POST_DOCTORAL";
  const isDoctoralOrPostDoc = level === "DOCTORAL" || level === "POST_DOCTORAL";
  const isUgOrPg = level === "UG" || level === "PG";
  const isSchoolLevel = level === "INTERMEDIATE" || level === "HIGH_SCHOOL";
  const isIntermediate = level === "INTERMEDIATE";
  // School entries name the place by what it is: a School at Secondary level, a College at Intermediate / Diploma / ITI.
  const institutionLabel = level === "HIGH_SCHOOL" ? "School Name" : isIntermediate ? "College Name" : "Institution Name";
  // Records saved before Specialization existed have this in Branch instead -
  // same legacy fallback as DegreeFields, so it doesn't just disappear.
  const doctoralSpecialization = degree?.specialization || (isDoctoral ? degree?.branch : "");
  return (
    // The wrapper is the size container: 1 column when the card is narrow, 2 at a comfortable width, 4 only when each
    // column can hold ~180px - the columns used to follow the browser window, so a card squeezed beside the sidebar or
    // next to its sibling was still cut into 4 slivers and its text ran together.
    <div className="@container h-full min-w-0">
      <QualCard level={level} label={label} view bodyClassName="grid grid-cols-1 gap-3 @xs:grid-cols-2 @3xl:grid-cols-4">
      {isDoctoralOrPostDoc && (
        <>
          <OptionalField label="Status" value={degree?.status ? PHD_STATUS_VIEW_LABELS[degree.status] : undefined} />
          <OptionalField label="Mode" value={degree?.mode ? PHD_MODE_VIEW_LABELS[degree.mode] : undefined} />
        </>
      )}
      {degree?.domain && <OptionalField label="Field of Study" value={EDUCATION_DOMAIN_LABELS[degree.domain as EducationDomain] ?? degree.domain} />}
      {/* Doctoral has no Course input - only render the row when a value exists. Post-Doctoral no longer shows Course
          (a value saved earlier stays stored, just not displayed). */}
      {degree?.course && !isPostDoc && <OptionalField label={isUgOrPg ? "Degree" : "Course"} value={degree.course} />}
      {isUgOrPg && degreeTypeOptions(degree?.course).length > 0 && <OptionalField label="Type of Degree" value={degree.degreeType} />}
      {isIntermediate && degree?.course === "Intermediate" && <OptionalField label="Subject" value={degree.subject} />}
      {isIntermediate && isDiplomaCourse(degree?.course) && <OptionalField label="Branch" value={degree.branch} />}
      {isIntermediate && degree?.course === "ITI" && <OptionalField label="Trade" value={degree.trade} />}
      {isDoctoralOrPostDoc ? (
        <OptionalField label="Specialization" value={doctoralSpecialization} />
      ) : !isSchoolLevel ? (
        <>
          <OptionalField label={isUgOrPg ? "Course/Branch" : "Branch"} value={degree?.branch} />
          {isUgOrPg && <OptionalField label="Specialization" value={degree?.specialization} />}
        </>
      ) : null}
      {isSchoolLevel && <OptionalField label="Board" value={degree?.board} />}
      {isUgOrPg || isDoctoralOrPostDoc ? (
        <>
          <OptionalField label="Institution Type" value={institutionTypeLabel(degree?.institutionType)} />
          {degree?.institutionType === "INSTITUTE" && <OptionalField label="College Type" value={collegeTypeLabel(degree?.collegeType)} />}
          {degree?.institutionType === "UNIVERSITY" && <OptionalField label="University Type" value={universityTypeLabel(degree)} />}
          <OptionalField label={institutionNameLabel(degree?.institutionType)} value={degree?.institutionName} />
          {degree?.institutionType === "INSTITUTE" && <OptionalField label="Affiliated University" value={degree?.affiliatedUniversity} />}
        </>
      ) : (
        <OptionalField label={institutionLabel} value={degree?.institutionName} />
      )}
      {isDoctoralOrPostDoc && <OptionalField label="Name of the Department" value={isPostDoc ? (degree?.departmentName || degree?.branch) : degree?.departmentName} />}
      {isDoctoralOrPostDoc && <OptionalField label={isPostDoc ? "Title of the Postdoc Thesis" : "Title of the Ph.D Thesis"} value={degree?.thesisTitle} />}
      <OptionalField label="Place" value={degree?.place} />
      <OptionalField label="Percentage / CGPA" value={degree?.percentageCgpa} />
      {isDoctoralOrPostDoc && <OptionalField label="Year of Registration" value={isRealYear(degree?.yearOfRegistration) ? degree?.yearOfRegistration : undefined} />}
      {isDoctoralOrPostDoc ? (
        degree?.status === "AWARDED" ? (
          <OptionalField label="Year of Award" value={isRealYear(degreeYear(degree, true)) ? degreeYear(degree, true) : undefined} />
        ) : degree?.status === "PURSUING" ? (
          <OptionalField label="Name of the Guide / Supervisor" value={degree?.nameOfTheGuideSupervisor} />
        ) : null
      ) : (
        <OptionalField label="Year of Passing" value={isRealYear(degreeYear(degree, false)) ? degreeYear(degree, false) : undefined} />
      )}
      <OptionalField label="Hall Ticket Number" value={degree?.hallTicketNumber} />
      {(isUgOrPg || isDoctoralOrPostDoc) && <OptionalField label="Additional Information (if any)" value={degree?.additionalInformation} />}
      {degree?.certificateUrl && (
        <div className="col-span-full">
          <a
            href={degree.certificateUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
          >
            <ExternalLink className="h-3.5 w-3.5" />View Certificate
          </a>
        </div>
      )}
      </QualCard>
    </div>
  );
}

export function DocLink({ url, label = "View Document" }: { url: string | undefined; label?: string }) {
  if (!url) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
    >
      <ExternalLink className="h-3.5 w-3.5" />{label}
    </a>
  );
}

// A labelled document link for the read-only views: the label is the stored
// field's own name (e.g. "Promotion Order"), the link text just says "View".
export function DocField({ label, url }: { label: string; url: string | undefined }) {
  if (!url) return null;
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground break-words">{label}</p>
      <DocLink url={url} label="View" />
    </div>
  );
}

export function ChipList({ values }: { values: string[] | undefined }) {
  const list = values ?? [];
  if (list.length === 0) return <p className="text-xs text-muted-foreground">None recorded.</p>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {list.map((v) => (
        <span key={v} className="inline-flex items-center rounded-full bg-muted px-2.5 py-1 text-xs">{v}</span>
      ))}
    </div>
  );
}
