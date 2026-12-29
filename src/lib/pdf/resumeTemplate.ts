import { formatCurrency, formatDMY } from "@/lib/utils";
import { escAttr, safeAnchor, safeImageSrc } from "@/lib/pdf/safeLink";
import { qualifiedExamName } from "@/lib/faculty/qualifiedExams";
import { isResumeSectionEnabled, type ResumeSectionKey } from "@/lib/pdf/resumeSections";
import { normalizeAcademicProfile } from "@/lib/faculty/academicProfileCompat";
import { facultyMobileNo } from "@/lib/faculty/mobileNo";
import { migratePersonalFlat } from "@/lib/faculty/fieldRenames";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { DESIGNATION_LABELS, FACULTY_STATUS_LABELS, ROLE_LABELS, RELIGION_LABELS, CASTE_LABELS } from "@/types";
import type { Religion, Caste } from "@/types";
import { currentTimetableAcademicYear } from "@/lib/college/academicSession";
import { buildTeachingLoadRows, formatClassColumn, type TeachingLoadRow } from "@/lib/teaching/buildTeachingLoadRows";
import { readPreviousTeachingAssignments, formatPassPercentage, subjectTypeText } from "@/lib/faculty/previousTeaching";
import type { PreviousTeachingAssignment } from "@/types";
import { allPreviousExperienceEntries, sortExperienceLatestFirst, totalYearsOfExperience, experienceBreakdown, formatDuration, durationBetween } from "@/lib/faculty/experienceCalc";

type TimestampLike = { toDate?: () => Date; seconds?: number; _seconds?: number } | string | null | undefined;

interface DegreeDetail {
  course?: string;
  degreeType?: string; // B.Tech / BE / M.Tech / ME - only when course is "B.Tech/BE" or "M.Tech/ME"
  branch?: string;
  specialization?: string; // Doctoral: shown instead of Branch. UG/PG: shown after Course/Branch
  degreeAndBranch?: string; // legacy - pre-split records that haven't been re-saved yet
  institutionName?: string;
  departmentName?: string; // Doctoral (Ph.D.) only - "Name of the Department"
  thesisTitle?: string; // Doctoral (Ph.D.) only - "Title of the Ph.D Thesis"
  percentageCgpa?: string;
  yearOfPassing?: number; // every level except Doctoral/Post-Doctoral
  yearOfAward?: number; // Doctoral/Post-Doctoral only
  status?: string; // Doctoral/Post-Doctoral only - Awarded/Pursuing
  mode?: string; // Doctoral/Post-Doctoral only - Full-Time/Part-Time
  certificateUrl?: string;
}

function degreeAndBranchLabel(d: DegreeDetail, useSpecialization = false): string {
  // Records saved before Specialization existed have it in Branch instead -
  // fall back to that so a pre-existing PhD entry doesn't just drop off the
  // resume the moment this field was added (same idea as the degreeAndBranch
  // fallback below, for the pre-split legacy shape).
  const secondary = useSpecialization ? (d.specialization || d.branch) : d.branch;
  const course = d.course && d.degreeType ? `${d.course} (${d.degreeType})` : d.course;
  // UG/PG entries (useSpecialization false) now also carry a Specialization after Course/Branch.
  const combined = [course, secondary, !useSpecialization ? d.specialization : ""].filter(Boolean).join(" ");
  return combined || d.degreeAndBranch || "";
}

interface CourseAssignment {
  code?: string;
  name?: string;
  weeklyCreditHours?: number;
}

interface TeachingAssignmentSummary {
  courses?: CourseAssignment[];
}

interface PreviousInstitution {
  institutionName?: string;
  place?: string; // "Place of the University/College"
  designation?: string;
  fromDate?: string;
  toDate?: string;
  fromYear?: number;
  toYear?: number;
  rolesResponsibilities?: string;
}

interface Publication {
  title?: string;
  coAuthors?: string;
  journalOrConference?: string;
  publicationYear?: number;
  indexing?: string;
  driveLink?: string;
}

interface LabEstablished {
  facilityDetails?: string;
  outcomes?: string;
}

interface FacultyProfileFieldsLike {
  highestQualification?: string;
  ugDetails?: DegreeDetail;
  additionalUgDetails?: DegreeDetail[];
  pgDetails?: DegreeDetail;
  additionalPgDetails?: DegreeDetail[];
  phdDetails?: DegreeDetail;
  additionalPhdDetails?: DegreeDetail[];
  postdoctoralFellowshipDetails?: DegreeDetail;
  netSletSetGateOthers?: string;
  qualifiedExam?: string;
  examScore?: string;
  qualifiedYear?: number;
  additionalQualifiedExams?: { exam?: import("@/types").QualifyingExamType; pleaseSpecifyExam?: string; examScore?: string; qualifiedYear?: number }[];

  teachingAssignment?: TeachingAssignmentSummary;
  teachingRolesResponsibilities?: string;
  industryRolesResponsibilities?: string;
  researchRolesResponsibilities?: string;
  academicExperience?: PreviousInstitution[];
  industryExperience?: PreviousInstitution[];
  researchExperience?: PreviousInstitution[];

  publications?: Publication[];
  publicationsFirstOrCorrespondingAuthor?: number;
  publicationsQ1OrHighImpact?: number;
  sciScopusCount?: number;
  wosCount?: number;
  conferencePapersCount?: number;
  bookChaptersCount?: number;
  reviewPublicationsCount?: number;
  totalPublications?: number;
  totalCitations?: number;
  hIndex?: number;
  i10Index?: number;

  newLabsEstablished?: LabEstablished[];

  monthlySalary?: number;
  grossAnnualCTC?: number;
  incrementsAwarded?: number;
  fundingConsultancyRevenueGeneration?: number;

  otherInformation?: string;
}

export interface ResumeData {
  /** The faculty Display Name to print in the heading instead of the Full Name (Settings > Website Display Name). */
  displayNameOverride?: string;
  /** Which sections to render. Absent = all of them, so any caller that
   *  doesn't offer the choice keeps producing the full resume. See
   *  lib/pdf/resumeSections.ts. */
  sections?: string[];
  // legalName (below) is the only display name - see facultyDisplayName()
  // usage in the header rendering.
  role?: string;
  designation?: string;
  /** R&D-managed publication records (see /api/college/publications) - the
   *  caller fetches these itself and passes them in, since this is the
   *  authoritative publication list; ap.publications below is a legacy
   *  self-reported fallback kept only for records this was never fetched for. */
  researchPublications?: Publication[];
  department?: string;
  employeeId?: string;
  email?: string;
  collegeEmail?: string;
  /** facultyMembers docs carry `mobileNo`; a users doc (Super Admin list) carries `phone`. */
  mobileNo?: string;
  phone?: string;
  profilePhotoUrl?: string;
  collegeName?: string;
  /** The college's current academic year ("2026-27"), for current teaching
   *  assignments that store none. Absent = worked out from today's date. */
  currentAcademicYear?: string;
  /** Uploaded Resume/CV file (Faculty edit page Documents section) - distinct
   *  from this generated document, surfaced as a link when present. */
  resumeUrl?: string;

  joiningDate?: TimestampLike;
  status?: string;
  isActive?: boolean;
  highestQualification?: string;
  // Legacy name for highestQualification on a not-yet-migrated faculty doc, and
  // the live key on a Supporting Staff record (a separate type, left as is).
  qualification?: string;
  specialization?: string;

  gender?: string;
  dateOfBirth?: TimestampLike;
  legalName?: string;
  fatherName?: string;
  motherName?: string;
  religion?: string;
  caste?: string;
  subCaste?: string;
  aadharNo?: string;
  panNo?: string;
  passportNo?: string;
  emergencyContactName?: string;
  emergencyContactRelation?: string;
  emergencyContactMobileNo?: string;
  ratificationStatus?: string;
  ratificationProceedingsNumber?: string;
  ratificationDate?: TimestampLike;
  maritalStatus?: string;
  spouseName?: string;
  numberOfChildren?: number;
  temporaryAddress?: string;
  permanentAddressSameAsTemporary?: boolean;
  permanentAddress?: string;
  bloodGroup?: string;

  academicProfile?: FacultyProfileFieldsLike;

  /** Live current teaching-assignment rows (course/section/subject), distinct from the
   *  Module 2 3-course summary - only populated for roles whose details page shows this
   *  (e.g. HOD's Faculty edit page). */
  /** Free-text Previous Teaching Assignments stored on the faculty record (Internal/External, Academic Year, Course, Year, Sem, Subject, Passing %). */
  previousTeachingAssignments?: unknown;
  teachingAssignments?: {
    courseName?: string;
    year?: number;
    sectionName?: string;
    subjectName?: string;
    subjectCode?: string;
    hoursPerWeek?: number;
    excludeFromResume?: boolean;
    assignmentAcademicYear?: string;
    assignmentSemester?: string;
    isPast?: boolean;
    passPercentage?: number;
    studentFeedback?: number;
  }[];
}

export function esc(value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Centered, ruled section heading, e.g. "EDUCATION" - always renders (rather than
 *  disappearing when a module is empty) so the document reads as complete even when
 *  a person's record hasn't had that module filled in yet. */
export function sectionTitle(title: string): string {
  return `<div class="section-title">${esc(title)}</div>`;
}

/** Two-line entry header used by Education / Experience / Projects - bold title
 *  + right-aligned meta on the first line, plain subtitle + bold right-aligned
 *  meta (usually dates) on the second. Either line's right side may be omitted. */
export function entry(title: string, titleRight: string, subtitle?: string, subtitleRight?: string, plainRight = false): string {
  const t = esc(title);
  if (!t) return "";
  // plainRight: the right-hand meta in ordinary weight rather than bold (the
  // Experience section's dates).
  const r = plainRight ? "r plain" : "r";
  const row1 = `<div class="entry-row"><span class="l">${t}</span><span class="${r}">${esc(titleRight)}</span></div>`;
  const row2 = subtitle || subtitleRight
    ? `<div class="entry-sub"><span class="l">${esc(subtitle)}</span><span class="${r}">${esc(subtitleRight)}</span></div>`
    : "";
  return `<div class="entry">${row1}${row2}</div>`;
}

/** Hollow-bullet list of achievement/fact lines under an entry. Falsy items are
 *  dropped so a bullet never renders for a field the record doesn't have. */
export function bullets(items: unknown[]): string {
  const rows = items.filter((i): i is string => typeof i === "string" && i.length > 0);
  if (!rows.length) return "";
  return `<ul class="bullets">${rows.map((i) => `<li>${i}</li>`).join("")}</ul>`;
}

/** A key/value cell in the compact personal/financial fact grid. Long free-text
 *  values pass wide=true to span the full grid width instead of a half column. */
export function detail(label: string, value: unknown, wide = false): string {
  const v = esc(value);
  if (!v) return "";
  return `<div class="fitem${wide ? " fitem-wide" : ""}"><span class="fk">${esc(label)}</span><span class="fv">${v}</span></div>`;
}

export function detailTable(rows: string): string {
  if (!rows.trim()) return "";
  return `<div class="fgrid">${rows}</div>`;
}

/** Simple bordered doc-link row (name + "View" link) - used for lists of
 *  uploaded certificates/documents, distinct from the inline .doc-link used
 *  under an education/publication entry. */
export function docLinkRow(label: string, url?: string): string {
  if (!label) return "";
  // Only a safe http(s) address becomes a link (lib/pdf/safeLink.ts); anything else leaves the row as a plain label.
  const anchor = safeAnchor(url, "View ↗", "color: #000;text-decoration:none;");
  return `<div class="entry"><div class="entry-row"><span class="l">${esc(label)}</span>${anchor ? `<span class="r">${anchor}</span>` : ""}</div></div>`;
}

/** Teaching Load as three tables: Current (this college, ongoing), Past Internal
 *  (this college - past recorded in the system plus typed-in previous rows marked
 *  Internal) and Past External (typed-in previous rows at another college, which
 *  carry the College name). A table with no rows is left out; the feedback column
 *  only appears when a past assignment has one. */
function renderTeachingLoadGroups(groups: { current: TeachingLoadRow[]; past: TeachingLoadRow[] }, previous: PreviousTeachingAssignment[] = []): string {
  const showFeedback = groups.past.some((r) => r.studentFeedback != null);
  const pct = (v: unknown) => (v != null && v !== "" ? `${esc(v)}%` : "");
  // "Data Structures (Theory)" - the Subject Type, when the row has one.
  const subjectWithType = (r: PreviousTeachingAssignment) => (r.subjectType ? `${r.subject} (${subjectTypeText(r.subjectType)})` : r.subject);
  const classOf = (r: PreviousTeachingAssignment) =>
    [r.course, r.year, r.semester].map((v) => String(v ?? "").trim()).filter(Boolean).join(" / ");
  const table = (headers: string[], rows: string[]) =>
    `<table class="data-table"><tr>${headers.map((h) => `<th>${h}</th>`).join("")}</tr>${rows.join("")}</table>`;

  const currentRows = groups.current.map(
    (r) => `<tr><td>${esc(r.academicYear)}</td><td>${esc(formatClassColumn(r))}</td><td>${esc(r.subject)}</td></tr>`
  );
  // Lab subjects ("... Lab", "CDS-LAB", "... Laboratory") are left out of the past internal table.
  const isLab = (subject?: string) => /\blabs?\b|\blaboratory\b/i.test(subject ?? "");
  const pastInternalRows = [
    ...groups.past.filter((r) => !isLab(r.subject)).map(
      (r) => `<tr><td>${esc(r.academicYear)}</td><td>${esc(formatClassColumn(r))}</td><td>${esc(r.subject)}</td><td>${pct(r.passPercentage)}</td>${showFeedback ? `<td>${pct(r.studentFeedback)}</td>` : ""}</tr>`
    ),
    ...previous.filter((r) => r.source !== "EXTERNAL" && !isLab(r.subject) && r.subjectType !== "PRACTICAL").map(
      (r) => `<tr><td>${esc(r.academicYear)}</td><td>${esc(classOf(r))}</td><td>${esc(subjectWithType(r))}</td><td>${esc(formatPassPercentage(r.passPercentage))}</td>${showFeedback ? "<td></td>" : ""}</tr>`
    ),
  ];
  const pastExternalRows = previous.filter((r) => r.source === "EXTERNAL").map(
    (r) => `<tr><td>${esc(r.collegeName)}</td><td>${esc(r.academicYear)}</td><td>${esc(classOf(r))}</td><td>${esc(subjectWithType(r))}</td><td>${esc(formatPassPercentage(r.passPercentage))}</td></tr>`
  );

  const block = (title: string, headers: string[], rows: string[]) =>
    rows.length ? `<div class="subheading">${title}</div>${table(headers, rows)}` : "";
  return (
    block("Current Teaching Assignments", ["Academic Year", "Year / Branch / Semester / Section", "Subject"], currentRows) +
    block("Past Teaching Assignments - Internal", ["Academic Year", "Year / Branch / Semester / Section", "Subject", "Passing %", ...(showFeedback ? ["Student Feedback %"] : [])], pastInternalRows) +
    block("Past Teaching Assignments - External", ["College", "Academic Year", "Course / Year / Semester", "Subject", "Passing %"], pastExternalRows)
  );
}

/** Renders a section's heading + body together, or nothing at all when the
 *  body is empty - a person's record with no data for a module simply
 *  doesn't get a module in their resume, rather than a placeholder. */
export function renderSection(title: string, body: string): string {
  // Wrapped in .section so the PDF renderer can keep a short section whole on
  // one page (see SECTION_SELECTOR in htmlToPdf.ts).
  return body.trim() ? `<div class="section">${sectionTitle(title)}${body}</div>` : "";
}

function degreeEntry(label: string, d?: DegreeDetail, useSpecialization = false, isHighest = false, note = ""): string {
  if (!d || (!degreeAndBranchLabel(d, useSpecialization) && !d.institutionName)) return "";
  const certAnchor = safeAnchor(d.certificateUrl, "View Certificate ↗");
  const certLink = certAnchor ? `<div class="doc-link">${certAnchor}</div>` : "";
  const secondary = degreeAndBranchLabel(d, useSpecialization);
  const year = useSpecialization ? d.yearOfAward : d.yearOfPassing;
  // Order: degree name, then college name, then View Certificate, then the tags.
  const degreeLine = `${label}${secondary ? ` - ${secondary}` : ""}${useSpecialization && d.departmentName ? ` · ${d.departmentName}` : ""}${useSpecialization && d.thesisTitle ? ` · Thesis: ${d.thesisTitle}` : ""}`;
  const degreeRow = `<div class="entry-sub"><span class="l">${esc(degreeLine)}</span><span class="r">${esc(year ? String(year) : "")}</span></div>`;
  const collegeRow = `<div class="entry-row"><span class="l">${esc(d.institutionName || label)}</span><span class="r">${esc(d.percentageCgpa || "")}</span></div>`;
  return (
    `<div class="entry">${degreeRow}${collegeRow}</div>` + certLink +
    (isHighest ? `<div class="hq-tag">Highest Qualification</div>` : "") + (note ? `<div class="hq-tag">${note}</div>` : "")
  );
}

function addressFacts(data: ResumeData): string {
  const permanent = data.permanentAddressSameAsTemporary ? data.temporaryAddress : data.permanentAddress;
  return detail("Temporary Address", data.temporaryAddress, true) + detail("Permanent Address", permanent, true);
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

export function getResumeHTML(rawData: ResumeData): string {
  // Lift legacy flat personal key names (passportNumber, bankAccountNo, ...) on un-migrated docs.
  const data = migratePersonalFlat(rawData as unknown as Record<string, unknown>) as unknown as ResumeData;
  // Lift legacy Academic Qualification key names on un-migrated docs.
  const ap = normalizeAcademicProfile(data.academicProfile);
  // Reads the caller's section choice; with none given every section renders,
  // so existing callers are untouched (see isResumeSectionEnabled).
  const on = (key: ResumeSectionKey) => isResumeSectionEnabled(data.sections, key);
  const roleLabel = data.role ? (ROLE_LABELS[data.role as keyof typeof ROLE_LABELS] ?? data.role) : "";
  const designationLabel = data.designation
    ? (DESIGNATION_LABELS[data.designation as keyof typeof DESIGNATION_LABELS] ?? data.designation)
    : "";
  const statusLabel = data.status
    ? (FACULTY_STATUS_LABELS[data.status as keyof typeof FACULTY_STATUS_LABELS] ?? data.status)
    : typeof data.isActive === "boolean"
    ? (data.isActive ? "Active" : "Inactive")
    : "";
  const subtitle = [designationLabel || roleLabel, data.department].filter(Boolean).join(" · ");

  // ── Header ───────────────────────────────────────────────────────────────
  const contactLines = [
    data.collegeName ? `College: ${esc(data.collegeName)}` : "",
    data.email ? `Email: ${esc(data.email)}` : "",
    facultyMobileNo(data) ? `Mobile: ${esc(facultyMobileNo(data))}` : "",
    data.employeeId ? `Employee ID: ${esc(data.employeeId)}` : "",
    safeAnchor(data.resumeUrl, "View Uploaded Resume ↗", "color: #000;text-decoration:none;"),
  ].filter(Boolean);

  // ── Education ────────────────────────────────────────────────────────────
  const docHighestQualification = data.highestQualification || data.qualification;
  const highestQualification = ap?.highestQualification || docHighestQualification;
  // Newest first: by the year of award / passing, so the latest degree leads and the oldest comes
  // last. An entry with no year (or a tie) falls back to the level order Ph.D., Postgraduate,
  // Undergraduate, so the result never depends on how the profile happens to list them.
  const degreeCandidates: { level: number; d?: DegreeDetail; label: string; doctoral: boolean }[] = [
    { level: 3, d: ap?.phdDetails, label: "Ph.D.", doctoral: true },
    ...(ap?.additionalPhdDetails ?? []).map((d) => ({ level: 3, d, label: "Ph.D.", doctoral: true })),
    { level: 2, d: ap?.pgDetails, label: "Postgraduate", doctoral: false },
    ...(ap?.additionalPgDetails ?? []).map((d) => ({ level: 2, d, label: "Postgraduate", doctoral: false })),
    { level: 1, d: ap?.ugDetails, label: "Undergraduate", doctoral: false },
    ...(ap?.additionalUgDetails ?? []).map((d) => ({ level: 1, d, label: "Undergraduate", doctoral: false })),
  ];
  const degreeYearOf = (d?: DegreeDetail) => Number((d?.yearOfAward ?? d?.yearOfPassing) || 0) || 0;
  const sortedDegrees = degreeCandidates
    .map((c, i) => ({ ...c, i, year: degreeYearOf(c.d) }))
    .sort((a, b) => b.year - a.year || b.level - a.level || a.i - b.i);
  // The degree the Highest Qualification came from - the entry whose course matches it
  // ("Ph.D" -> the Ph.D. entry), else the highest-level degree on record - is tagged under its college.
  const hqKey = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  const withInstitution = sortedDegrees.filter((c) => c.d?.institutionName);
  const hqDegree = highestQualification
    ? (withInstitution.find((c) => hqKey(c.d?.course) === hqKey(highestQualification) || hqKey(c.label) === hqKey(highestQualification))
      ?? [...withInstitution].sort((a, b) => b.level - a.level || b.year - a.year)[0])
    : undefined;
  // Ph.D. Status ("AWARDED (PART_TIME)") belongs to the Ph.D. entry, so it is printed under that
  // college. Only if that entry has nothing to print does it stay as a line after the degrees.
  const phdStatusText = (ap?.phdDetails?.status || ap?.phdDetails?.mode)
    ? `Ph.D. Status: ${[esc(ap?.phdDetails?.status), ap?.phdDetails?.mode ? `(${esc(ap.phdDetails.mode)})` : ""].filter(Boolean).join(" ")}`
    : "";
  let phdStatusPlaced = false;
  const educationEntries = sortedDegrees.map((c) => {
    const isPrimaryPhd = !!phdStatusText && c.d === ap?.phdDetails;
    const html = degreeEntry(c.label, c.d, c.doctoral, c === hqDegree, isPrimaryPhd ? phdStatusText : "");
    if (isPrimaryPhd && html) phdStatusPlaced = true;
    return html;
  }).join("");
  // Highest Qualification leads the section, centred, set off from the degree entries by a line.
  const highestQualificationBlock = highestQualification
    ? `<div class="highest-qual"><span class="fk">Highest Qualification:</span> ${esc(highestQualification)}</div>`
    : "";
  const educationExtras = bullets([
    !phdStatusPlaced && phdStatusText,
    (ap?.postdoctoralFellowshipDetails?.status || ap?.postdoctoralFellowshipDetails?.mode) && `Postdoctoral Status: ${[esc(ap?.postdoctoralFellowshipDetails?.status), ap?.postdoctoralFellowshipDetails?.mode ? `(${esc(ap.postdoctoralFellowshipDetails.mode)})` : ""].filter(Boolean).join(" ")}`,
    ap?.netSletSetGateOthers === "YES" && ap?.qualifiedExam &&
      `${esc(ap.qualifiedExam)} Qualified${ap.qualifiedYear ? ` (${esc(ap.qualifiedYear)})` : ""}${ap.examScore ? ` - Exam Score: ${esc(ap.examScore)}` : ""}`,
    // Exams 2, 3, ... (the first is the line above, unchanged).
    ...(ap?.netSletSetGateOthers === "YES" ? (ap?.additionalQualifiedExams ?? []) : []).flatMap((e) => {
      const name = qualifiedExamName(e.exam, e.pleaseSpecifyExam);
      return name ? [`${esc(name)} Qualified${e.qualifiedYear ? ` (${esc(e.qualifiedYear)})` : ""}${e.examScore ? ` - Exam Score: ${esc(e.examScore)}` : ""}`] : [];
    }),
  ]);
  const educationBody = educationEntries || educationExtras
    ? highestQualificationBlock + educationEntries + educationExtras
    : highestQualificationBlock;

  // ── Professional experience ─────────────────────────────────────────────
  // Internal (time served since Date of Joining) / External (Academic +
  // Industry + Research Experience entries combined) - computed live the
  // same way as the faculty profile page (FacultyProfileHub) and CSV export,
  // rather than read from a separately-stored, rarely-written field.
  const previousExperienceEntries = allPreviousExperienceEntries(ap);
  const hasPreviousExperience = previousExperienceEntries.length > 0;
  const hasJoiningDate = !!data.joiningDate;
  const internalExperienceDuration = totalYearsOfExperience(undefined, data.joiningDate as Parameters<typeof formatDMY>[0]);
  const externalExperienceDuration = totalYearsOfExperience(previousExperienceEntries, undefined);
  const totalExperienceYears = experienceBreakdown(previousExperienceEntries, data.joiningDate as Parameters<typeof formatDMY>[0]).total;

  // Each experience entry's own Roles/Responsibilities, plus any legacy shared text no entry
  // could hold (see FacultyProfileFields.teachingRolesResponsibilities).
  const roleBullets = (label: string, entries: PreviousInstitution[] | undefined, unplaced: string | undefined) => [
    ...sortExperienceLatestFirst(entries ?? [])
      .filter((e) => e.rolesResponsibilities?.trim())
      .map((e) => `${label} Roles/Responsibilities${e.institutionName ? ` (${esc(e.institutionName)})` : ""}: ${esc(e.rolesResponsibilities)}`),
    unplaced?.trim() && `${label} Roles/Responsibilities: ${esc(unplaced)}`,
  ];
  const rolesBullets = bullets([
    ...roleBullets("Academic", ap?.academicExperience, ap?.teachingRolesResponsibilities),
    ...roleBullets("Industry", ap?.industryExperience, ap?.industryRolesResponsibilities),
    ...roleBullets("Research", ap?.researchExperience, ap?.researchRolesResponsibilities),
  ]);
  // External, Internal and Total on ONE line (each only when there is data for it).
  const experienceTotalsLine = `<span style="white-space:nowrap">` + [
    hasPreviousExperience && `External: ${formatDuration(externalExperienceDuration)}`,
    hasJoiningDate && `Internal: ${formatDuration(internalExperienceDuration)}`,
    (hasJoiningDate || hasPreviousExperience) && `Total Experience: ${esc(totalExperienceYears)} years`,
  ].filter(Boolean).join(" &nbsp;|&nbsp; ") + `</span>`;
  const experienceOverviewBullets = bullets([
    (hasJoiningDate || hasPreviousExperience) && experienceTotalsLine,
    data.specialization && `Specialization: ${esc(data.specialization)}`,
  ]);

  // The college's own name heads this block (printed in capitals by
  // .subheading), so it is not repeated beside the designation below. A resume
  // generated without a college name keeps the plain "Internal Experience".
  const internalHeading = data.collegeName?.trim() || "Internal Experience";
  const internalEntry = entry(
    designationLabel || roleLabel || "Faculty",
    "",
    data.department || "",
    data.joiningDate ? `${formatDMY(data.joiningDate)} - ${data.isActive === false ? "Left" : "Present"}` : "",
    true
  );
  const internalBullets = bullets([
    hasJoiningDate && `Internal Experience: ${formatDuration(internalExperienceDuration)}`,
  ]);
  const hasInternalData = hasJoiningDate || !!data.collegeName || !!designationLabel;
  const internalContent = hasInternalData
    ? `${internalEntry}${internalBullets}`
    : `<div class="empty-note">No internal experience recorded.</div>`;
  const internalSection = `<div class="subheading">${esc(internalHeading)}</div>${internalContent}`;

  const externalEntries = previousExperienceEntries.length
    ? sortExperienceLatestFirst(previousExperienceEntries)
        .map((pi) => {
          // Prefers the real dates; falls back to the legacy year-only value
          // for a record that hasn't been re-saved under the new shape yet.
          const from = pi.fromDate ? formatDMY(pi.fromDate) : (pi.fromYear ? String(pi.fromYear) : "");
          const to = pi.toDate ? formatDMY(pi.toDate) : (pi.toYear ? String(pi.toYear) : "");
          const range = from || to ? `${from} - ${to}` : "";
          const institution = pi.institutionName || "Previous Institution";
          // Same legacy year-only fallback as experienceCalc's rowDates (anchored to Jan 1).
          const rowDuration = durationBetween(
            pi.fromDate ?? (pi.fromYear ? `${pi.fromYear}-01-01` : undefined),
            pi.toDate ?? (pi.toYear ? `${pi.toYear}-01-01` : undefined),
          );
          const hasDuration = rowDuration.years > 0 || rowDuration.months > 0 || rowDuration.days > 0;
          // Laid out like the internal block above: the institution's name as
          // the heading (capitals, by .subheading), then designation and dates.
          return `<div class="subheading">${esc(pi.place ? `${institution}, ${pi.place}` : institution)}</div>` +
            entry(pi.designation || "Experience", range, undefined, undefined, true) +
            bullets([hasDuration && `External Experience: ${formatDuration(rowDuration)}`]);
        })
        .join("")
    : `<div class="subheading">External Experience</div><div class="empty-note">No external experience recorded.</div>`;
  const externalSection = externalEntries;

  // The institutions first; the totals, specialization and roles close the
  // section, set apart by a rule so they don't read as part of the last
  // institution above them.
  const experienceSummary = experienceOverviewBullets + rolesBullets;
  const experienceBody = internalSection + externalSection +
    (experienceSummary ? `<div class="exp-summary">${experienceSummary}</div>` : "");

  // ── Teaching load ────────────────────────────────────────────────────────
  // Current and past assignments, kept as two separate tables - current
  // course/section assignments + the Module 2 course summary vs. structured
  // past assignments (past rows carry a pass %, current ones never do).
  const teachingLoadGroups = buildTeachingLoadRows({
    currentAssignments: data.teachingAssignments,
    staticCourses: ap?.teachingAssignment?.courses,
    department: data.department,
  });
  // NSS / Sports / Skill Building aren't teaching load - hide them from both the
  // current and the previous rows ("SKILL-BUILDING", "Skill Building", "NSS/Sports"...).
  const NOT_TEACHING_LOAD = /\b(nss|sports?)\b|skill[\s_-]*building/i;
  const keep = (r: { subject?: string; courseName?: string }) => !NOT_TEACHING_LOAD.test(`${r.subject ?? ""} ${r.courseName ?? ""}`);
  // A current assignment is by definition this academic year's, but most are
  // stored without one (only a past assignment is ever asked for it), which
  // left the column blank. A year the row does carry is kept as it is.
  const currentAcademicYear = data.currentAcademicYear?.trim() || currentTimetableAcademicYear();
  teachingLoadGroups.current = teachingLoadGroups.current
    .filter(keep)
    .map((r) => (r.academicYear?.trim() ? r : { ...r, academicYear: currentAcademicYear }));
  teachingLoadGroups.past = teachingLoadGroups.past.filter(keep);
  const previousTeaching = readPreviousTeachingAssignments(data).filter((p) => !NOT_TEACHING_LOAD.test(p.subject ?? ""));
  const teachingLoadTables = renderTeachingLoadGroups(teachingLoadGroups, previousTeaching);
  const teachingLoadBody = teachingLoadTables;


  // ── Research publications ───────────────────────────────────────────────
  const publicationStatsBullets = bullets([
    ap?.totalPublications &&
      `Total Publications: ${esc(ap.totalPublications)}${ap.publicationsFirstOrCorrespondingAuthor ? ` (${esc(ap.publicationsFirstOrCorrespondingAuthor)} as first/corresponding author)` : ""}`,
    ap?.publicationsQ1OrHighImpact && `Q1 / High Impact Publications: ${esc(ap.publicationsQ1OrHighImpact)}`,
    (ap?.sciScopusCount || ap?.wosCount) &&
      `Indexing: SCI/Scopus ${ap?.sciScopusCount ?? 0} · Web of Science ${ap?.wosCount ?? 0}`,
    (ap?.conferencePapersCount || ap?.bookChaptersCount || ap?.reviewPublicationsCount) &&
      `Conference Papers: ${ap?.conferencePapersCount ?? 0} · Book Chapters: ${ap?.bookChaptersCount ?? 0} · Review Publications: ${ap?.reviewPublicationsCount ?? 0}`,
    (ap?.totalCitations || ap?.hIndex || ap?.i10Index) &&
      `Citations: ${ap?.totalCitations ?? 0} · h-Index: ${ap?.hIndex ?? 0} · i10-Index: ${ap?.i10Index ?? 0}`,
  ]);
  const publicationList = data.researchPublications?.length ? data.researchPublications : ap?.publications;
  const publicationEntries = publicationList?.length
    ? publicationList
        .filter((p) => p.title)
        .map((p, i) => {
          const meta = [p.coAuthors, p.journalOrConference].filter(Boolean).join(" · ");
          const indexingAndYear = [p.indexing, p.publicationYear ? String(p.publicationYear) : ""].filter(Boolean).join(" · ");
          const pubAnchor = safeAnchor(p.driveLink, "View Publication ↗");
          const link = pubAnchor ? `<div class="doc-link">${pubAnchor}</div>` : "";
          return (
            entry(`${i + 1}. ${p.title}`, indexingAndYear, meta) + link
          );
        })
        .join("")
    : "";
  const publicationsBody = publicationEntries + publicationStatsBullets;

  // ── Personal & contact details ──────────────────────────────────────────
  const personalBody = detailTable(
    detail("Status", statusLabel) +
    detail(
      data.status === "INTERVIEW_DONE" ? "Expected to Join" : "Date of Joining",
      data.joiningDate ? formatDMY(data.joiningDate) : ""
    ) +
    detail("Date of Birth", data.dateOfBirth ? formatDMY(data.dateOfBirth) : "") +
    detail("Gender", data.gender) +
    detail("Blood Group", data.bloodGroup) +
    detail("Marital Status", data.maritalStatus) +
    detail("Full Name (as per SSC)", facultyDisplayName(data) || data.legalName) +
    detail("Father Name", data.fatherName) +
    detail("Mother Name", data.motherName) +
    detail("Spouse Name", data.spouseName) +
    detail("Number of Children", data.numberOfChildren) +
    detail("Religion", data.religion ? (RELIGION_LABELS[data.religion as Religion] ?? data.religion) : undefined) +
    detail("Caste", data.caste && data.caste !== "BC" ? (CASTE_LABELS[data.caste as Caste] ?? data.caste) : undefined) +
    detail("Sub Caste", data.subCaste) +
    detail("Aadhar No", data.aadharNo) +
    detail("PAN No", data.panNo) +
    detail("Passport No", data.passportNo) +
    detail("Emergency Contact Name", data.emergencyContactName) +
    detail("Emergency Contact Relation", data.emergencyContactRelation) +
    detail("Emergency Contact Mobile No", data.emergencyContactMobileNo) +
    addressFacts(data)
  );

  // ── Financial standing ──────────────────────────────────────────────────
  const financialBody = ap ? detailTable(
    detail("Monthly Salary (₹)", ap.monthlySalary ? formatCurrency(ap.monthlySalary) : "") +
    detail("Gross Annual CTC (₹)", ap.grossAnnualCTC ? formatCurrency(ap.grossAnnualCTC) : "") +
    detail("Increments Awarded", ap.incrementsAwarded ? formatCurrency(ap.incrementsAwarded) : "") +
    detail("Funding/Consultancy Revenue Generation (₹)", ap.fundingConsultancyRevenueGeneration ? formatCurrency(ap.fundingConsultancyRevenueGeneration) : "")
  ) : "";

  // ── Other information ────────────────────────────────────────────────────
  const otherInfoBody = ap?.otherInformation ? `<p class="summary-text">${esc(ap.otherInformation)}</p>` : "";

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>${DOCUMENT_STYLES}</style>
</head>
<body>
<div class="page">
  <div class="resume-header">
    <div class="header-left">
      ${safeImageSrc(data.profilePhotoUrl)
        ? `<img class="avatar" src="${escAttr(safeImageSrc(data.profilePhotoUrl))}" alt="">`
        : `<div class="avatar-fallback">${esc(initials(data.displayNameOverride || facultyDisplayName(data)))}</div>`}
      <div>
        <div class="name">${esc(data.displayNameOverride || facultyDisplayName(data))}</div>
        ${subtitle ? `<div class="subtitle">${esc(subtitle)}</div>` : ""}
      </div>
    </div>
    <div class="contact-block">
      ${contactLines.map((l) => `<div>${l}</div>`).join("")}
    </div>
  </div>

  ${on("personal") ? renderSection("Personal", personalBody) : ""}
  ${on("education") ? renderSection("Academic Details", educationBody).replace('class="section"', 'class="section academic"') : ""}
  ${on("experience") ? renderSection("Experience", experienceBody) : ""}
  ${on("teachingLoad") ? renderSection("Teaching", teachingLoadBody) : ""}
  ${on("research") ? renderSection("Research & Innovation", publicationsBody) : ""}
  ${on("otherInfo") ? renderSection("Other Information", otherInfoBody) : ""}
  ${on("financial") ? renderSection("Financial Standing", financialBody) : ""}

  <div class="footer">Date: ${esc(formatDMY(new Date()))}. For internal use of the institution only.</div>
</div>
</body>
</html>`;
}

/** Shared print-document CSS (page geometry, section headings, entry/bullet/
 *  fact-grid layout) - reused as-is by every htmlToPdf.ts-rendered document
 *  (resume, candidate profile, ...) so they share one visual language and one
 *  place to fix layout/pagination bugs. Class names are part of this contract:
 *  entry()/bullets()/detail()/docLinkRow()/sectionTitle() above all emit markup
 *  built against these exact selectors. */
export const DOCUMENT_STYLES = `
  * { box-sizing: border-box; }
  html { background: #ffffff; color-scheme: light only; }
  html, body { margin: 0; padding: 0; }
  body { font-family: Calibri, Arial, Helvetica, sans-serif; font-size: 12.5px; line-height: 1.45; color: #000; background: #ffffff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }

  /* Nothing may run past its box: long words, URLs, emails and names wrap
     wherever they have to instead of overflowing or overlapping a neighbour. */
  .page, .page * { overflow-wrap: anywhere; word-break: break-word; min-width: 0; }
  .section { margin: 0; }

  /* Free-flowing document - spans as many A4 pages as the content needs, with
     the top/bottom breathing room supplied per-page via page.pdf()'s margin. */
  .page { width: 210mm; background: #ffffff; padding: 0 15mm 8mm; }

  .resume-header { display: flex; justify-content: space-between; align-items: center; gap: 16px; border-bottom: 2px solid #000; padding-bottom: 8px; margin-bottom: 10px; }
  .header-left { display: flex; align-items: center; gap: 14px; flex: 1 1 55%; min-width: 0; }
  .avatar { width: 84px; height: 105px; border-radius: 2px; object-fit: cover; object-position: top; border: 1px solid #000; flex-shrink: 0; }
  .avatar-fallback { width: 84px; height: 105px; border-radius: 2px; color: #000; display: flex; align-items: center; justify-content: center; font-size: 26px; font-weight: bold; flex-shrink: 0; }
  .name { font-size: 26px; font-weight: bold; color: #000; }
  .subtitle { font-size: 13.5px; font-weight: 600; color: #000; margin-top: 3px; }
  .college { font-size: 12px; color: #000; margin-top: 2px; }
  .contact-block { text-align: right; font-size: 11.5px; line-height: 1.6; flex: 0 1 45%; min-width: 0; }

  /* Centered with flexbox (not padding + line-height) - html2canvas approximates
     font baseline position with a measurement heuristic that isn't always exact,
     so text drifts within symmetric padding instead of sitting truly centered.
     Flex centering is geometric, not font-metric-based, so it renders correctly. */
  .section-title { display: flex; align-items: center; justify-content: center; padding: 12px 0; line-height: 1; font-weight: bold; font-size: 13px; letter-spacing: 0.6px; text-transform: uppercase; border-top: 1px solid #000; border-bottom: 1px solid #000; margin: 14px 0 8px; break-after: avoid-page; }

  .entry { margin-bottom: 6px; break-inside: avoid-page; }
  .entry-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; font-weight: bold; font-size: 12.5px; color: #000; }
  .entry-row .l { flex: 1 1 auto; min-width: 0; }
  .entry-row .r { flex: 0 0 auto; white-space: nowrap; text-align: right; }
  .exp-summary { margin-top: 12px; padding-top: 8px; border-top: 1px solid #000; }
  .entry-row .r.plain, .entry-sub .r.plain { font-weight: normal; font-style: normal; font-size: 12px; color: #000; }
  .entry-sub { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; font-size: 12px; font-style: italic; color: #000; }
  .entry-sub .l { flex: 1 1 auto; min-width: 0; }
  .entry-sub .r { flex: 0 0 auto; white-space: nowrap; text-align: right; font-weight: bold; font-style: normal; }

  /* Academic Details: no rule under the heading - Highest Qualification sits right under it, then its own rule. */
  .section.academic .section-title { border-bottom: none; margin-bottom: 0; padding-bottom: 6px; }
  .highest-qual { font-size: 12px; text-align: center; margin: 2px 0 8px; padding-bottom: 6px; border-bottom: 1px solid #000; }
  .hq-tag { font-size: 11px; font-weight: bold; color: #000; margin: 1px 0 3px; }
  .highest-qual .fk { font-weight: bold; }
  .bullets { margin: 2px 0 10px; padding: 0; list-style: none; }
  .bullets li { position: relative; padding-left: 14px; margin-bottom: 3px; font-size: 12px; break-inside: avoid-page; }
  .bullets li::before { content: "○"; position: absolute; left: 0; top: 1px; font-size: 8px; }

  .summary-text { font-size: 12.5px; line-height: 1.5; white-space: pre-wrap; margin: 0 0 8px; }
  .subheading { font-weight: bold; font-size: 12px; text-transform: uppercase; letter-spacing: 0.3px; color: #000; margin: 8px 0 3px; break-after: avoid-page; }
  .subheading:first-child { margin-top: 0; }
  .empty-note { font-size: 12px; color: #000; font-style: italic; margin: 3px 0 8px; }

  /* Compact 2-up key/value grid - used for personal/financial facts, which are
     simple label:value pairs rather than narrative achievements. Built with
     flexbox + explicit width/margin (not CSS Grid) - html2canvas 1.x only
     recognizes display:grid as a display-type flag and never actually lays
     out grid tracks, so a real grid here would collapse to a single column
     (misaligned) in the generated PDF even though it looks fine in a browser. */
  .fgrid { display: flex; flex-wrap: wrap; margin: 3px 0 10px; }
  .fitem { width: 48%; margin: 0 4% 6px 0; font-size: 12px; padding: 2.5px 0; break-inside: avoid-page; }
  .fitem:nth-child(2n) { margin-right: 0; }
  .fitem-wide { width: 100%; margin-right: 0; }
  .fitem .fk { color: #000; font-weight: 600; }
  .fitem .fk::after { content: ": "; }
  .fitem .fv { color: #000; }

  /* vertical-align: middle explicitly - table cells default to middle in a real
     browser, but html2canvas doesn't reliably resolve that implicit default
     (same class of measurement quirk as .section-title above), so text drifts
     down to sit on the bottom border instead of centering in the cell. */
  table.data-table { width: 100%; border-collapse: collapse; table-layout: auto; margin: 4px 0 10px; }
  table.data-table tr { break-inside: avoid-page; }
  table.data-table th { color: #000; padding: 4px 8px; font-size: 11.5px; text-align: left; vertical-align: middle; border: 1px solid #000; }
  table.data-table td { padding: 4px 8px; font-size: 11.5px; vertical-align: middle; border: 1px solid #000; }

  .doc-link { margin: 2px 0 6px; font-size: 11px; }
  .doc-link a { color: #000; text-decoration: none; }
  .doc-link a:hover { text-decoration: underline; }

  .footer { margin-top: 10px; padding-top: 6px; border-top: 1px solid #000; font-size: 10px; color: #000; text-align: center; }
`;
