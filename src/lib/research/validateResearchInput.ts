import { isPlainObject, Rules, unsafeLinkProblem, type Json } from "@/lib/research/inputRules";

// Server-side shape validation for the Research & Innovation modules that had none: publications, Ph.D. supervision,
// research services, seed funding, research profile and citation metrics. Each returns the FIRST problem as a message for a
// 400, or null. `previous` is the stored record (or its `details`): a value it already holds is not judged again, so an
// existing record can still be corrected on its other fields (see inputRules.ts). Completeness ("is every starred field
// filled") stays with the forms and the routes' own required-field checks; this layer is about the TYPE, the allowed values,
// the length and the safety of what arrives.

const YEAR_MAX = () => new Date().getFullYear() + 1;
const MONEY_MAX = 1e11; // Rs. 10,000 crore
const COUNT_MAX = 1_000_000;
const TEXT_LONG = { max: 5000, multiline: true } as const;

const PUBLICATION_TYPES = ["JOURNAL", "CONFERENCE", "BOOK_CHAPTER", "TEXT_BOOK"] as const;
const AUTHOR_CATEGORIES = ["FIRST_AUTHOR", "CO_AUTHOR", "CORRESPONDING_AUTHOR"] as const;
const AUTHOR_TYPES = ["FACULTY", "STUDENT"] as const;
const INDEXES = ["SCOPUS", "WOS_ESCI", "WOS_SCIE", "WOS"] as const;
const QUARTILES = ["Q1", "Q2", "Q3", "Q4", "NA"] as const;
const ISSN_FORMAT = /^\d{4}-\d{3}[\dX]$/; // the form always stores "1234-5678" (formatIssn)
const DOI_FORMAT = /10\.\d{4,9}\/\S+/;

const done = (r: Rules): string | null => r.first;

// ================================================================= publications
/**
 * `body` is a create / edit request: the legacy flat fields and / or `details`. `previous` = the stored publication (flat fields
 * at its top level, `details` inside it).
 */
export function validatePublicationInput(body: Json, previous?: Json): string | null {
  const flat = new Rules(body, previous ?? {});
  flat.text("uid", "Staff Member", { max: 128 });
  flat.text("title", "Title", { max: 1000 });
  flat.text("coAuthors", "Co-Authors", { max: 5000, multiline: true });
  flat.text("citation", "Citation", { max: 3000, multiline: true });
  flat.text("journalOrConference", "Journal / Conference", { max: 500 });
  flat.int("publicationYear", "Publication Year", { min: 1900, max: YEAR_MAX() });
  flat.text("indexing", "Indexing", { max: 300 });
  flat.link("driveLink", "Paper Link");
  for (const [k, label] of [["department", "Department"], ["authorPosition", "Author Position"], ["venueType", "Venue Type"], ["facultyOrStudent", "Faculty or Student"],
    ["impactFactor", "Impact Factor"], ["sjr", "SJR"], ["quartile", "Quartile"], ["isbnIssn", "ISBN / ISSN"]] as const) flat.text(k, label, { max: 200 });
  flat.text("rejectionReason", "Reason", { max: 2000, multiline: true });
  flat.oneOf("decision", "Decision", ["APPROVED", "REJECTED"]);
  if (flat.first) return flat.first;

  if (body.details === undefined) return null;
  if (!isPlainObject(body.details)) return "Publication details must be an object.";
  const storedDetails = previous?.details;
  return validatePublicationDetails(body.details, isPlainObject(storedDetails) ? storedDetails : {});
}

export function validatePublicationDetails(d: Json, previous: Json = {}): string | null {
  const r = new Rules(d, previous);
  r.oneOf("type", "Type of Publication", PUBLICATION_TYPES, { required: true });
  r.text("title", "Title", { required: true, min: 2, max: 1000 });
  r.text("researchDomain", "Research Domain", { max: 300 });
  const sdg = r.list("sdgGoals", "SDG Mapped", 17);
  if (sdg && sdg.some((g) => !Number.isInteger(g) || (g as number) < 1 || (g as number) > 17)) r.fail("SDG Mapped must list goals from 1 to 17.");
  for (const [k, label] of [["journalName", "Name of the Journal"], ["conferenceName", "Name of the Conference"], ["organizedBy", "Organized By"],
    ["bookName", "Name of the Book"], ["publisherName", "Name of the Publisher"]] as const) r.text(k, label, { max: 500 });
  r.link("providedBookLink", "Link of the Book");
  r.text("issnNumber", "ISSN Number", { max: 20, pattern: ISSN_FORMAT, patternMessage: "ISSN Number must look like 1234-5678." });
  r.text("isbnNumber", "ISBN Number", { max: 40 }); // its own check digit rule: checkIsbnForSave
  const indexed = r.list("indexedIn", "Indexed", 4);
  if (indexed && indexed.some((x) => typeof x !== "string" || !(INDEXES as readonly string[]).includes(x))) r.fail("Indexed has a value that is not allowed.");
  r.oneOf("quartile", "Quartile", QUARTILES);
  r.text("impactFactor", "Impact Factor", { max: 30 });
  // The date the flat Publication Year is taken from: an invalid one is refused, never replaced by this year.
  r.monthYear("monthYearOfPublication", "Month & Year of Publication", { required: d.type === "JOURNAL" || d.type === "CONFERENCE" || d.type === "TEXT_BOOK" });
  r.monthYear("monthYearOfIndex", "Month & Year of Index");
  r.link("scopusOrWosLink", "Scopus/WoS Link of the Paper");
  r.link("publishedPaperLink", "Published Paper Link");
  r.text("doi", "DOI", { max: 300, pattern: DOI_FORMAT, patternMessage: "DOI must look like 10.1000/example (a doi.org link is also accepted)." });
  if (typeof d.doi === "string" && d.doi !== previous.doi && unsafeLinkProblem(d.doi.replace(/^doi:\s*/i, "")) === "scheme") r.fail("DOI must not be a link with a scheme other than http or https.");
  r.text("citeAs", "Cite the paper as", { max: 3000, multiline: true });
  for (const [k, label] of [["isExtensionOfConference", "Extension of Conference"], ["isPublisherInRnDPolicyAnnexure", "Publisher in R&D Annexure"],
    ["hasInternationalCollaboration", "International Collaboration"], ["hasIndustryCollaboration", "Industry Collaboration"]] as const) r.bool(k, label);

  // authors: a list of 1 to 100, each fully described the way the form requires (an Internal faculty author by Employee ID,
  // any other by name). Counts are server-derived and never trusted.
  if (!Array.isArray(d.authors)) {
    r.fail("At least one author is required.");
  } else if (JSON.stringify(d.authors) !== JSON.stringify(previous.authors)) {
    if (d.authors.length === 0) r.fail("At least one author is required.");
    else if (d.authors.length > 100) r.fail("A publication can have at most 100 authors.");
    else d.authors.forEach((a, i) => {
      const n = i + 1;
      if (!isPlainObject(a)) return r.fail(`Author ${n} is not valid.`);
      const ar = new Rules(a);
      ar.text("name", `Author ${n} Name`, { max: 200 });
      ar.oneOf("category", `Author ${n} Category`, AUTHOR_CATEGORIES);
      ar.oneOf("authorType", `Author ${n} Type`, AUTHOR_TYPES);
      ar.text("facultyId", `Author ${n} Employee ID`, { max: 50 });
      ar.text("studentRegistrationNumber", `Author ${n} Registration Number`, { max: 50 });
      ar.text("affiliationCollegeId", `Author ${n} College`, { max: 100 });
      ar.text("affiliationCollegeName", `Author ${n} College Name`, { max: 300 });
      ar.text("affiliationCountry", `Author ${n} Country`, { max: 100 });
      ar.bool("isInternal", `Author ${n} Internal`);
      for (const p of ar.problems) r.fail(p);
      if (!ar.problems.length) {
        const byId = a.isInternal === true && a.authorType === "FACULTY";
        const named = typeof a.name === "string" && a.name.trim() !== "";
        const identified = typeof a.facultyId === "string" && a.facultyId.trim() !== "";
        if (byId ? !identified : !named) r.fail(`Author ${n} details are incomplete.`);
      }
    });
  }
  return done(r);
}

// ================================================================= Ph.D. supervision
const PHD_SUPERVISOR = ["JNTUK", "OTHER"] as const;
const PHD_GUIDE = ["SUPERVISOR", "CO_SUPERVISOR"] as const;
const SCOPE = ["NATIONAL", "INTERNATIONAL"] as const;
const AWARD_NATURE = ["GOVERNMENT", "PRIVATE"] as const;

/** A paper row of Seed Funding / Ph.D. supervision (SeedFundingPaperItem). */
export function paperItem(r: Rules): void {
  r.scalars("Paper", 2000);
  r.text("title", "Title", { max: 1000 });
  r.text("journalOrConference", "Journal / Conference", { max: 500 });
  r.text("doi", "DOI", { max: 300 });
  r.text("citeAs", "Cite As", { max: 3000, multiline: true });
  r.link("paperUrl", "Paper Link");
}
/** A patent row (SeedFundingPatentItem). */
export function patentItem(r: Rules): void {
  r.scalars("Patent", 2000);
  r.text("applicationNo", "Application No", { max: 100 });
  r.text("patentTitle", "Patent Title", { max: 1000 });
  r.text("status", "Status", { max: 50 });
  r.link("proofUrl", "Proof Link");
}

export function validatePhdInput(body: Json, previous?: Json): string | null {
  const r = new Rules(body, previous ?? {});
  r.text("uid", "Staff Member", { max: 128 });
  r.oneOf("recognizedSupervisor", "Recognized Supervisor", PHD_SUPERVISOR);
  r.text("otherUniversityName", "University Name", { max: 300 });
  r.oneOf("guideStatus", "Guide Status", PHD_GUIDE);
  r.text("scholarName", "Scholar Name", { max: 200 });
  if (typeof body.scholarName === "string" && body.scholarName.trim() === "" && body.scholarName !== previous?.scholarName) r.fail("Scholar Name is required.");
  r.text("scholarDepartment", "Scholar Department", { max: 200 });
  r.text("scholarAffiliation", "Scholar Affiliation", { max: 300 });
  r.text("scholarPhone", "Phone Number of Scholar", { max: 20, pattern: /^[0-9+\-()\s]{3,20}$/, patternMessage: "Phone Number of Scholar can only have digits, spaces, + - and brackets." });
  r.text("yearOfAllocation", "Year of Scholar Allocation", { max: 4, pattern: /^(19[5-9]\d|20\d{2}|2100)$/, patternMessage: "Year of Scholar Allocation must be a four-digit year." });
  r.link("allotmentOrderUrl", "Allotment Order");
  r.int("yearsCompleted", "Years Completed", { min: 0, max: 60 });
  r.yesNo("degreeAwarded", "Degree Awarded");
  r.date("dateOfAward", "Date of Award");
  r.link("awardedDegreeProofUrl", "Awarded Degree Proof");
  r.records("papersPublished", "Papers Published", 100, paperItem);
  r.records("patents", "Patents", 100, patentItem);
  r.yesNo("fellowshipReceived", "Fellowship Received");
  r.oneOf("fellowshipType", "Fellowship Type", SCOPE);
  r.text("fellowshipName", "Fellowship Name", { max: 300 });
  r.number("fellowshipAmount", "Fellowship Amount", { min: 0, max: MONEY_MAX });
  r.yesNo("awardsReceived", "Awards Received");
  r.text("awardName", "Award Name", { max: 300 });
  r.oneOf("awardType", "Award Type", SCOPE);
  r.oneOf("awardNature", "Award Nature", AWARD_NATURE);
  r.text("awardDetails", "Award Details", TEXT_LONG);
  r.text("rejectionReason", "Reason", { max: 2000, multiline: true });
  r.oneOf("decision", "Decision", ["APPROVED", "REJECTED"]);
  return done(r);
}

// ================================================================= research services
const SERVICE_TYPES = ["CONFERENCE", "WORKSHOP", "REVIEWER", "EDITOR"] as const;
const EVENT_NATURE = ["ONLINE", "OFFLINE", "HYBRID"] as const;
const FUND_NATURE = ["EXTERNAL_GRANT", "INSTITUTIONAL_GRANT", "SANCTIONED_PROJECT_GRANT"] as const;
const REVIEWER_TYPES = ["JOURNAL", "CONFERENCE"] as const;
const EDITORIAL_ROLES = ["EDITOR", "CHIEF_EDITOR", "ASSOCIATE_EDITOR", "GUEST_EDITOR", "SECTION_EDITOR"] as const;
const EDITOR_PUBLICATIONS = ["JOURNAL", "BOOK", "EDITED_BOOK", "CONFERENCE_PROCEEDINGS", "SPECIAL_ISSUE"] as const;

export function validateResearchServiceInput(body: Json, previous?: Json): string | null {
  const r = new Rules(body, previous ?? {});
  r.text("uid", "Staff Member", { max: 128 });
  r.oneOf("serviceType", "Service Type", SERVICE_TYPES);
  r.yesNo("organized", "Organized");
  r.oneOf("eventType", "Event Type", SCOPE);
  r.oneOf("eventNature", "Event Nature", EVENT_NATURE);
  r.oneOf("fundNature", "Nature of Fund", FUND_NATURE);
  r.text("title", "Title", { max: 1000 });
  r.int("convenersCount", "Number of Conveners", { min: 0, max: 1000 });
  r.int("committeeMembersCount", "Number of Committee Members", { min: 0, max: 10000 });
  r.int("noOfDays", "Number of Days", { min: 0, max: 3650 });
  r.text("academicYear", "Academic Year", { max: 20, pattern: /^\d{4}(\s*[-/]\s*\d{2,4})?$/, patternMessage: "Academic Year must look like 2025-26." });
  r.date("startDate", "Start Date");
  r.date("endDate", "End Date");
  if (!r.first && typeof body.startDate === "string" && typeof body.endDate === "string" && body.startDate && body.endDate
    && (body.startDate !== previous?.startDate || body.endDate !== previous?.endDate)) {
    const iso = (v: string) => (/^\d{2}-\d{2}-\d{4}$/.test(v) ? `${v.slice(6)}-${v.slice(3, 5)}-${v.slice(0, 2)}` : v);
    if (iso(body.endDate) < iso(body.startDate)) r.fail("End Date cannot be before Start Date.");
  }
  for (const [k, label] of [["amountSanctioned", "Amount Sanctioned"], ["amountReceived", "Amount Received"], ["expenditureMade", "Expenditure Made"]] as const) {
    r.number(k, label, { min: 0, max: MONEY_MAX });
  }
  for (const [k, label] of [["sanctionedLetterUrl", "Sanctioned Letter"], ["brochureUrl", "Brochure"], ["scheduleUrl", "Schedule"], ["completionReportUrl", "Completion Report"],
    ["conferenceProceedingsUrl", "Conference Proceedings"], ["conferenceProceedingsLink", "Proceedings Link"], ["reviewerCertificateUrl", "Reviewer Certificate"],
    ["editorAppointmentLetterUrl", "Appointment Letter"], ["editorPublicationUrl", "Publication Link"]] as const) r.link(k, label);
  r.int("resourcePersonsCount", "Number of Resource Persons", { min: 0, max: 10000 });
  for (const [k, label] of [["papersReceived", "Papers Received"], ["papersAccepted", "Papers Accepted"], ["papersPublishedCount", "Papers Published"], ["papersIndexedCount", "Papers Indexed"],
    ["participantsRegisteredInternal", "Internal Participants"], ["participantsRegisteredExternal", "External Participants"], ["papersAttendedInternal", "Internal Papers Attended"],
    ["papersAttendedExternal", "External Papers Attended"], ["editorPapersChaptersHandled", "Papers / Chapters Handled"]] as const) r.int(k, label, { min: 0, max: COUNT_MAX });
  r.oneOf("reviewerType", "Reviewer Type", REVIEWER_TYPES);
  r.text("reviewerPublicationName", "Publication Name", { max: 500 });
  r.text("reviewerPublisherName", "Publisher Name", { max: 500 });
  r.text("reviewerPaperTitle", "Paper Title", { max: 1000 });
  r.date("reviewerReviewDate", "Review Date");
  r.oneOf("editorialRole", "Editorial Role", EDITORIAL_ROLES);
  r.oneOf("editorPublicationType", "Publication Type", EDITOR_PUBLICATIONS);
  r.text("editorPublicationName", "Publication Name", { max: 500 });
  r.text("editorPublisher", "Publisher", { max: 500 });
  r.text("editorPublisherOther", "Publisher (Other)", { max: 500 });
  r.text("editorIssnIsbn", "ISSN / ISBN", { max: 60 });
  r.oneOf("editorScope", "Scope", SCOPE);
  r.text("editorIndexedIn", "Indexed In", { max: 300 });
  r.text("editorResponsibilities", "Responsibilities", TEXT_LONG);
  r.text("editorRemarks", "Remarks", TEXT_LONG);
  r.records("conveners", "Conveners", 100, (x) => { x.scalars("Convener", 500); x.text("name", "Name", { max: 200 }); x.text("department", "Department", { max: 200 }); x.text("type", "Role", { max: 60 }); });
  r.records("committeeMembers", "Committee Members", 300, (x) => { x.scalars("Committee member", 500); x.text("name", "Name", { max: 200 }); x.text("department", "Department", { max: 200 }); });
  r.records("resourcePersons", "Resource Persons", 200, (x) => { x.scalars("Resource person", 500); x.text("name", "Name", { max: 200 }); x.text("affiliation", "Affiliation", { max: 300 }); x.text("phone", "Phone", { max: 30 }); });
  r.text("rejectionReason", "Reason", { max: 2000, multiline: true });
  r.oneOf("decision", "Decision", ["APPROVED", "REJECTED"]);
  return done(r);
}

// ================================================================= seed funding
export function validateSeedFundingInput(body: Json, previous?: Json): string | null {
  const r = new Rules(body, previous ?? {});
  r.text("uid", "Staff Member", { max: 128 });
  r.text("title", "Title", { max: 1000 });
  r.int("durationMonths", "Duration (Months)", { min: 0, max: 600 });
  r.text("objectives", "Objectives", TEXT_LONG);
  r.text("tentativeOutcomes", "Tentative Outcomes", TEXT_LONG);
  r.text("piName", "PI Name", { max: 200 });
  r.text("piDepartment", "PI Department", { max: 200 });
  r.int("studentsInvolvedCount", "Number of Students Involved", { min: 0, max: 1000 });
  r.records("students", "Students", 200, (x) => {
    x.scalars("Student", 300);
    x.text("name", "Name", { max: 200 }); x.text("department", "Department", { max: 200 }); x.text("regdNumber", "Regd. No", { max: 50 }); x.text("yearOfStudy", "Year of Study", { max: 20 });
  });
  r.oneOf("projectStatus", "Project Status", ["SANCTIONED", "COMPLETED"]);
  r.date("dateSanctioned", "Date Sanctioned");
  r.date("dateOfStart", "Date of Start");
  r.text("financialYearOfStart", "Financial Year of Start", { max: 20, pattern: /^\d{4}(\s*[-/]\s*\d{2,4})?$/, patternMessage: "Financial Year of Start must look like 2025-26." });
  for (const [k, label] of [["totalAmountSanctioned", "Total Amount Sanctioned"], ["recurringAmount", "Recurring Amount"], ["nonRecurringAmount", "Non-Recurring Amount"]] as const) r.number(k, label, { min: 0, max: MONEY_MAX });
  r.records("equipmentProcured", "Equipment Procured", 200, (x) => {
    x.scalars("Equipment", 500);
    x.text("name", "Name", { max: 300 }); x.text("makeModel", "Make / Model", { max: 300 }); x.text("softwareOrHardware", "Software / Hardware", { max: 50 }); x.text("purpose", "Purpose", { max: 1000 });
    x.number("amount", "Amount", { min: 0, max: MONEY_MAX });
  });
  r.records("papersPublished", "Papers Published", 200, paperItem);
  r.records("patents", "Patents", 200, patentItem);
  for (const [k, label] of [["studentsProjectsUG", "UG Projects"], ["studentsProjectsPG", "PG Projects"], ["studentsProjectsPhD", "Ph.D. Projects"],
    ["studentsTrainedCount", "Students Trained"], ["externalFundedProposalsApplied", "External Proposals Applied"]] as const) r.int(k, label, { min: 0, max: COUNT_MAX });
  r.link("progressReportUrl", "Progress Report");
  r.link("utilizationCertificateUrl", "Utilization Certificate");
  r.text("rejectionReason", "Reason", { max: 2000, multiline: true });
  r.oneOf("decision", "Decision", ["APPROVED", "REJECTED"]);
  return done(r);
}

// ================================================================= research profile (one record per person)
const ORCID_FORMAT = /^(https?:\/\/(www\.)?orcid\.org\/)?\d{4}-\d{4}-\d{4}-\d{3}[\dXx]$/;

/**
 * The five researcher IDs. At least one must be given (the form says so; the server never did). Only the ORCID has a fixed
 * format; the others are free text within a sane length, and the IRINS profile is a web address.
 */
export function validateResearchProfileInput(body: Json, previous?: Json): string | null {
  const r = new Rules(body, previous ?? {});
  r.text("orcidId", "ORCID iD", { max: 100, pattern: ORCID_FORMAT, patternMessage: "ORCID iD must look like 0000-0000-0000-0000." });
  r.text("scopusAuthorId", "Scopus Author ID", { max: 100 });
  r.text("researcherId", "Researcher ID", { max: 100 });
  r.text("googleScholarId", "Google Scholar ID", { max: 200 });
  r.link("irinsProfile", "IRINS Profile");
  if (r.first) return r.first;
  const keys = ["orcidId", "scopusAuthorId", "researcherId", "googleScholarId", "irinsProfile"];
  if (!keys.some((k) => typeof body[k] === "string" && (body[k] as string).trim() !== "")) return "Enter at least one researcher ID.";
  return null;
}

// ================================================================= citation metrics (one record per person)
export const CITATION_KEYS = ["totalCitations", "hIndex", "citationsExcludingSelf", "hIndexExcludingSelf"] as const;
const CITATION_LABELS: Record<(typeof CITATION_KEYS)[number], string> = {
  totalCitations: "Total Citations", hIndex: "h-index", citationsExcludingSelf: "Citations Excluding Self-Citations", hIndexExcludingSelf: "h-index Excluding Self-Citations",
};
export const CITATION_MAX = 100_000_000;

/** The citation value as a whole number, or null when it is not one (a number, or numeric text such as "120"). */
export function citationNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isInteger(v) ? v : null;
  if (typeof v === "string" && /^\s*\d{1,9}\s*$/.test(v)) return Number(v.trim());
  return null;
}

export function validateCitationMetricsInput(body: Json): string | null {
  for (const k of CITATION_KEYS) {
    const v = body[k];
    if (v === undefined || v === null || v === "") return "All citation metrics fields are required and must be valid numbers";
    const n = citationNumber(v);
    if (n === null) return `${CITATION_LABELS[k]} must be a whole number, 0 or more.`;
    if (n < 0) return `${CITATION_LABELS[k]} cannot be less than 0.`;
    if (n > CITATION_MAX) return `${CITATION_LABELS[k]} cannot be more than ${CITATION_MAX.toLocaleString("en-IN")}.`;
  }
  return null;
}

// ================================================================= a bare decision (research profile / citation metrics review)
export function validateDecisionInput(body: Json): string | null {
  const r = new Rules(body);
  r.oneOf("decision", "Decision", ["APPROVED", "REJECTED"]);
  r.text("rejectionReason", "Reason", { max: 2000, multiline: true });
  return done(r);
}

// ================================================================= one row of the publications bulk import
/**
 * A row of the R&D publications import, judged before the import reads any of its fields (a null row or a number where text
 * belongs used to throw inside the import - a 500 for the whole file). A bad row is reported on its own line; the other rows
 * still import. The row's own business rules (owner found, year, duplicates) stay in the import route.
 */
export function validateImportRow(row: unknown): string | null {
  if (!isPlainObject(row)) return "This row is not valid.";
  const r = new Rules(row);
  r.text("ownerName", "SVECW-First Author", { max: 200 });
  r.text("citation", "Publication Details", { max: 5000, multiline: true });
  r.text("year", "Month & Year", { max: 40 });
  r.text("sourceTitle", "Name of the Journal / Conference", { max: 500 });
  r.text("indexed", "Indexed", { max: 300 });
  r.link("paperLink", "Paper Link");
  r.link("scopusLink", "Scopus Link");
  for (const [k, label] of [["department", "Department"], ["authorPosition", "Author Position"], ["venueType", "Venue Type"], ["facultyOrStudent", "Faculty or Student"],
    ["impactFactor", "Impact Factor"], ["sjr", "SJR"], ["quartile", "Quartile"], ["isbnIssn", "ISBN / ISSN"]] as const) r.text(k, label, { max: 200 });
  return done(r);
}
