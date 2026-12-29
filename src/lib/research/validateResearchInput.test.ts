import { describe, expect, it } from "vitest";
import { isMonthYear, isRealDate, MAX_RESEARCH_BODY_BYTES, researchBodyProblem, unsafeLinkProblem, yearOfMonthYear } from "./inputRules";
import {
  citationNumber, validateCitationMetricsInput, validateDecisionInput, validatePhdInput, validatePublicationInput,
  validateResearchProfileInput, validateResearchServiceInput, validateSeedFundingInput,
} from "./validateResearchInput";

// R6: server-side input rules. Valid input passes, invalid input is named in a message for a 400, boundaries sit exactly
// where the rule says, and a value the stored record already holds is never judged again.

const YEAR = new Date().getFullYear();
const AUTHOR = { name: "Ext Author", category: "FIRST_AUTHOR", authorType: "FACULTY", isInternal: false, affiliationCollegeId: "OTHERS", affiliationCollegeName: "Elsewhere" };
const JOURNAL = (over: Record<string, unknown> = {}) => ({
  type: "JOURNAL", title: "A Paper", researchDomain: "AI", sdgGoals: [9], journalName: "Journal of Things", issnNumber: "1234-5678", publisherName: "Pub",
  indexedIn: ["SCOPUS"], quartile: "Q1", monthYearOfPublication: "2026-03", monthYearOfIndex: "2026-04", scopusOrWosLink: "https://scopus.com/x",
  publishedPaperLink: "doi.org/10.1000/abc", doi: "10.1000/abc", citeAs: "A. Author, 2026.", authors: [AUTHOR], hasInternationalCollaboration: false, hasIndustryCollaboration: false, ...over,
});
const text = (n: number) => "a".repeat(n);

describe("links", () => {
  it.each([
    "https://example.org/a?b=c#d", "http://example.org", "HTTPS://EXAMPLE.ORG", "doi.org/10.1000/x", "www.springer.com/book", "ds", "", "  https://example.org  ",
  ])("accepts %j", (v) => expect(unsafeLinkProblem(v)).toBeNull());
  it.each([
    "javascript:alert(1)", " javascript:alert(1)", "JaVaScRiPt:alert(1)", "java\tscript:alert(1)", "java\nscript:alert(1)", "\u200bjavascript:alert(1)", "jav&#x61;script:alert(1)".replace("jav&#x61;", "jav"),
    "data:text/html;base64,PHNjcmlwdD4=", "vbscript:msgbox(1)", "file:///etc/passwd", "blob:https://x/1", "ftp://x/y", "mailto:a@b.c", "tel:123", "intent://x#Intent;end", "about:blank",
  ])("refuses the scheme in %j", (v) => expect(unsafeLinkProblem(v)).toBe("scheme"));
  it.each(["http:evil.example", "https:///evil", "https://a b.example", "https://"])("refuses the malformed address %j", (v) => expect(unsafeLinkProblem(v)).toBe("form"));
  it("refuses a link longer than 2048 characters", () => {
    expect(unsafeLinkProblem(`https://example.org/${text(2028)}`)).toBeNull(); // exactly 2048
    expect(unsafeLinkProblem(`https://example.org/${text(2029)}`)).toBe("length");
  });
});

describe("dates", () => {
  it("isRealDate: real days in YYYY-MM-DD or DD-MM-YYYY only", () => {
    for (const ok of ["2026-02-28", "2024-02-29", "28-02-2026", "1900-01-01", "2100-12-31"]) expect(isRealDate(ok), ok).toBe(true);
    for (const bad of ["2026-02-30", "2025-02-29", "2026-13-01", "2026-00-10", "31-04-2026", "26-1-2026", "2026/02/28", "1899-12-31", "2101-01-01", "yesterday", "", "2026-02-28T00:00:00Z"]) expect(isRealDate(bad), bad).toBe(false);
  });
  it("isMonthYear: a real month up to next year", () => {
    expect(isMonthYear("2026-03")).toBe(true);
    expect(isMonthYear(`${YEAR + 1}-12`)).toBe(true);
    for (const bad of [`${YEAR + 2}-01`, "1899-12", "2026-13", "2026-00", "2026-3", "2026", "March 2026", ""]) expect(isMonthYear(bad), bad).toBe(false);
  });
  it("yearOfMonthYear never guesses", () => {
    expect(yearOfMonthYear("2023-07")).toBe(2023);
    for (const bad of [undefined, null, "", "abc", "2023-13", "99-01", 2023]) expect(yearOfMonthYear(bad)).toBeUndefined();
  });
});

describe("researchBodyProblem (every R&D body)", () => {
  it.each([null, [], "text", 5, true, undefined])("refuses a body that is not an object: %j", (b) => expect(researchBodyProblem(b)).toMatch(/JSON object/));
  it("accepts an ordinary object", () => expect(researchBodyProblem({ title: "x", papers: [{ paperUrl: "https://a.org" }] })).toBeNull());
  it("refuses an unsafe link anywhere in the body, whatever the field is called", () => {
    for (const body of [{ driveLink: "javascript:alert(1)" }, { papers: [{ paperUrl: "data:text/html,x" }] }, { a: { b: { proofUrl: "vbscript:x" } } }, { x: { homeHref: "file:///c" } }])
      expect(researchBodyProblem(body), JSON.stringify(body)).toMatch(/not a web address/);
  });
  it("does not judge a link the stored record already holds", () => {
    expect(researchBodyProblem({ brochureUrl: "ftp://old.example/x" }, { brochureUrl: "ftp://old.example/x" })).toBeNull();
    expect(researchBodyProblem({ brochureUrl: "ftp://new.example/x" }, { brochureUrl: "ftp://old.example/x" })).not.toBeNull();
  });
  it("refuses prototype-pollution keys and dotted paths", () => {
    expect(researchBodyProblem(JSON.parse('{"__proto__":{"x":1}}'))).not.toBeNull();
    expect(researchBodyProblem({ "details.title": "x" })).not.toBeNull();
  });
  it("caps nesting, list length, text length and total size (Firestore's 1 MiB document limit)", () => {
    let deep: unknown = "x"; for (let i = 0; i < 12; i++) deep = { a: deep };
    expect(researchBodyProblem(deep)).toMatch(/nested/);
    expect(researchBodyProblem({ l: new Array(501).fill(1) })).toMatch(/too many/);
    expect(researchBodyProblem({ l: new Array(500).fill(1) })).toBeNull();
    expect(researchBodyProblem({ t: text(20_001) })).toMatch(/too long/);
    expect(researchBodyProblem({ t: text(20_000) })).toBeNull();
    const many = { rows: Array.from({ length: 30 }, () => ({ t: text(19_000) })) };
    expect(JSON.stringify(many).length).toBeGreaterThan(MAX_RESEARCH_BODY_BYTES);
    expect(researchBodyProblem(many)).toMatch(/too large/);
  });
});

describe("validatePublicationInput", () => {
  it("accepts a complete journal record, and one with only the legacy flat fields", () => {
    expect(validatePublicationInput({ details: JOURNAL() })).toBeNull();
    expect(validatePublicationInput({ title: "Flat", coAuthors: "A, B", journalOrConference: "J", publicationYear: 2020, indexing: "Scopus", driveLink: "https://x.org/p" })).toBeNull();
  });
  it("accepts the other publication types", () => {
    expect(validatePublicationInput({ details: { type: "TEXT_BOOK", title: "A Book", isbnNumber: "9781234567897", providedBookLink: "https://x.org/b", monthYearOfPublication: "2020-01", authors: [AUTHOR] } })).toBeNull();
    expect(validatePublicationInput({ details: { type: "BOOK_CHAPTER", title: "Chapter", bookName: "Book", authors: [AUTHOR] } })).toBeNull(); // no date: optional for a chapter
  });

  describe("details", () => {
    it.each([
      ["details that is not an object", { details: "x" }, /must be an object/],
      ["details that is a list", { details: [] }, /must be an object/],
      ["an unknown type", { details: JOURNAL({ type: "PODCAST" }) }, /Type of Publication/],
      ["no type", { details: JOURNAL({ type: undefined }) }, /Type of Publication is required/],
      ["a title that is not text", { details: JOURNAL({ title: { a: 1 } }) }, /Title must be text/],
      ["a one-character title", { details: JOURNAL({ title: "A" }) }, /at least 2/],
      ["a title over 1000 characters", { details: JOURNAL({ title: text(1001) }) }, /1000 characters/],
      ["SDGs outside 1-17", { details: JOURNAL({ sdgGoals: [0] }) }, /SDG/],
      ["18 SDGs", { details: JOURNAL({ sdgGoals: Array.from({ length: 18 }, (_, i) => (i % 17) + 1) }) }, /at most 17/],
      ["an ISSN without its hyphen", { details: JOURNAL({ issnNumber: "12345678" }) }, /1234-5678/],
      ["a malformed ISSN", { details: JOURNAL({ issnNumber: "12-34" }) }, /1234-5678/],
      ["an unknown index", { details: JOURNAL({ indexedIn: ["GOOGLE"] }) }, /Indexed/],
      ["indexedIn as text", { details: JOURNAL({ indexedIn: "SCOPUS" }) }, /must be a list/],
      ["an unknown quartile", { details: JOURNAL({ quartile: "Q9" }) }, /Quartile/],
      ["a collaboration flag that is text", { details: JOURNAL({ hasIndustryCollaboration: "yes" }) }, /Yes or No/],
      ["a publication date of 'soon'", { details: JOURNAL({ monthYearOfPublication: "soon" }) }, /month and year/],
      ["a month 13", { details: JOURNAL({ monthYearOfPublication: "2026-13" }) }, /month and year/],
      ["a date far in the future", { details: JOURNAL({ monthYearOfPublication: `${YEAR + 5}-01` }) }, /month and year/],
      ["no publication date for a journal", { details: JOURNAL({ monthYearOfPublication: undefined }) }, /Month & Year of Publication is required/],
      ["a javascript: paper link", { details: JOURNAL({ publishedPaperLink: "javascript:alert(1)" }) }, /http/],
      ["a data: Scopus link", { details: JOURNAL({ scopusOrWosLink: "data:text/html,<script>" }) }, /http/],
      ["a javascript: book link", { details: { type: "TEXT_BOOK", title: "Book", providedBookLink: "javascript:alert(1)", monthYearOfPublication: "2020-01", authors: [AUTHOR] } }, /http/],
      ["a DOI that is not a DOI", { details: JOURNAL({ doi: "not-a-doi" }) }, /DOI must look like/],
      ["a DOI with a script scheme", { details: JOURNAL({ doi: "javascript:alert(1)//10.1000/abc" }) }, /DOI/],
      ["a citation that is a number", { details: JOURNAL({ citeAs: 5 }) }, /must be text/],
    ])("refuses %s", (_n, body, message) => expect(validatePublicationInput(body as never)).toMatch(message));
  });

  describe("authors", () => {
    it.each([
      ["no authors list", { details: JOURNAL({ authors: undefined }) }, /At least one author/],
      ["authors that is not a list", { details: JOURNAL({ authors: "Ann" }) }, /At least one author/],
      ["an empty authors list", { details: JOURNAL({ authors: [] }) }, /At least one author/],
      ["101 authors", { details: JOURNAL({ authors: Array.from({ length: 101 }, () => AUTHOR) }) }, /at most 100/],
      ["an author that is a string", { details: JOURNAL({ authors: ["Ann"] }) }, /Author 1 is not valid/],
      ["an author with no name", { details: JOURNAL({ authors: [{ ...AUTHOR, name: "  " }] }) }, /Author 1 details are incomplete/],
      ["a name that is a number", { details: JOURNAL({ authors: [{ ...AUTHOR, name: 5 }] }) }, /Name must be text/],
      ["a 201-character name", { details: JOURNAL({ authors: [{ ...AUTHOR, name: text(201) }] }) }, /200 characters/],
      ["a bad category", { details: JOURNAL({ authors: [{ ...AUTHOR, category: "BOSS" }] }) }, /Category/],
      ["a bad author type", { details: JOURNAL({ authors: [{ ...AUTHOR, authorType: "ROBOT" }] }) }, /Type/],
      ["isInternal as text", { details: JOURNAL({ authors: [{ ...AUTHOR, isInternal: "true" }] }) }, /Internal/],
      ["an internal faculty author with no Employee ID", { details: JOURNAL({ authors: [{ ...AUTHOR, isInternal: true, name: "Ann", facultyId: "" }] }) }, /Author 1 details are incomplete/],
      ["the second author broken", { details: JOURNAL({ authors: [AUTHOR, { ...AUTHOR, name: "" }] }) }, /Author 2 details are incomplete/],
    ])("refuses %s", (_n, body, message) => expect(validatePublicationInput(body as never)).toMatch(message));

    it("accepts an internal faculty author identified by Employee ID alone (the server fills the name in), and 100 authors", () => {
      expect(validatePublicationInput({ details: JOURNAL({ authors: [{ ...AUTHOR, isInternal: true, name: "", facultyId: "E100" }] }) })).toBeNull();
      expect(validatePublicationInput({ details: JOURNAL({ authors: Array.from({ length: 100 }, () => AUTHOR) }) })).toBeNull();
    });
  });

  describe("flat fields", () => {
    it.each([
      [{ title: { a: 1 } }, /Title must be text/], [{ title: text(1001) }, /1000 characters/], [{ publicationYear: "2020" }, /must be a number/], [{ publicationYear: 2020.5 }, /whole number/],
      [{ publicationYear: 1899 }, /less than 1900/], [{ publicationYear: YEAR + 2 }, /more than/], [{ driveLink: "javascript:alert(1)" }, /http/], [{ coAuthors: 5 }, /must be text/], [{ decision: "MAYBE" }, /Decision/],
    ])("refuses %j", (body, message) => expect(validatePublicationInput(body as never)).toMatch(message));
    it("boundaries: year 1900 and next year are fine", () => {
      expect(validatePublicationInput({ publicationYear: 1900 })).toBeNull();
      expect(validatePublicationInput({ publicationYear: YEAR + 1 })).toBeNull();
    });
  });

  describe("records that already exist are not re-judged", () => {
    const stored = { details: JOURNAL({ issnNumber: "12345678", monthYearOfPublication: "March 2020", publishedPaperLink: "ftp://old.example/p", doi: "legacy", authors: [{ ...AUTHOR, name: "" }] }), publicationYear: 1850, driveLink: "ftp://old.example/p" };
    it("an edit that keeps the legacy values and changes only the title passes", () => {
      expect(validatePublicationInput({ details: { ...stored.details, title: "Corrected title" }, publicationYear: 1850, driveLink: "ftp://old.example/p" }, stored)).toBeNull();
    });
    it("but a legacy value that is changed to another bad value is refused", () => {
      expect(validatePublicationInput({ details: { ...stored.details, issnNumber: "9999" } }, stored)).toMatch(/1234-5678/);
      expect(validatePublicationInput({ details: { ...stored.details, publishedPaperLink: "javascript:x" } }, stored)).toMatch(/http/);
    });
  });
});

describe("validatePhdInput", () => {
  const OK = {
    recognizedSupervisor: "JNTUK", otherUniversityName: "", guideStatus: "SUPERVISOR", scholarName: "A Scholar", scholarDepartment: "CSE", scholarAffiliation: "VWU", scholarPhone: "+91 98765-43210",
    yearOfAllocation: "2022", allotmentOrderUrl: "https://firebasestorage.googleapis.com/v0/b/x/o/y", yearsCompleted: 2, degreeAwarded: "YES", dateOfAward: "2025-01-31",
    awardedDegreeProofUrl: "https://x.org/p", papersPublished: [{ title: "P", journalOrConference: "J", doi: "10.1/x", paperUrl: "https://x.org/p" }], patents: [{ applicationNo: "1", patentTitle: "T", status: "Filed", proofUrl: "https://x.org/q" }],
    fellowshipReceived: "YES", fellowshipType: "NATIONAL", fellowshipName: "UGC", fellowshipAmount: 250000, awardsReceived: "NO", awardDetails: "none",
  };
  it("accepts a full record and the minimal one", () => {
    expect(validatePhdInput(OK)).toBeNull();
    expect(validatePhdInput({ recognizedSupervisor: "OTHER", guideStatus: "CO_SUPERVISOR", scholarName: "Ab" })).toBeNull();
  });
  it.each([
    [{ recognizedSupervisor: "ANU" }, /Recognized Supervisor/], [{ recognizedSupervisor: 1 }, /Recognized Supervisor/], [{ recognizedSupervisor: ["JNTUK"] }, /Recognized Supervisor/],
    [{ guideStatus: "BOSS" }, /Guide Status/], [{ guideStatus: {} }, /Guide Status/],
    [{ scholarName: 42 }, /Scholar Name must be text/], [{ scholarName: { a: 1 } }, /Scholar Name must be text/], [{ scholarName: ["x"] }, /Scholar Name must be text/], [{ scholarName: "   " }, /Scholar Name is required/], [{ scholarName: text(201) }, /200 characters/],
    [{ scholarDepartment: text(201) }, /200 characters/], [{ otherUniversityName: text(301) }, /300 characters/], [{ scholarAffiliation: text(301) }, /300 characters/],
    [{ scholarPhone: "call me" }, /Phone/], [{ scholarPhone: "1".repeat(21) }, /20 characters/],
    [{ yearOfAllocation: "20x2" }, /four-digit year/], [{ yearOfAllocation: "1949" }, /four-digit year/], [{ yearOfAllocation: 2022 }, /must be text/],
    [{ allotmentOrderUrl: "javascript:alert(1)" }, /http/], [{ awardedDegreeProofUrl: "data:text/html,x" }, /http/],
    [{ yearsCompleted: -1 }, /less than 0/], [{ yearsCompleted: 61 }, /more than 60/], [{ yearsCompleted: 2.5 }, /whole number/], [{ yearsCompleted: "3" }, /must be a number/],
    [{ degreeAwarded: "MAYBE" }, /Degree Awarded/], [{ fellowshipReceived: true }, /Fellowship Received/],
    [{ dateOfAward: "31-02-2025" }, /valid date/], [{ dateOfAward: "tomorrow" }, /valid date/], [{ dateOfAward: 20250101 }, /must be a date/],
    [{ fellowshipType: "LOCAL" }, /Fellowship Type/], [{ awardType: "LOCAL" }, /Award Type/], [{ awardNature: "NGO" }, /Award Nature/],
    [{ fellowshipAmount: -5 }, /less than 0/], [{ fellowshipAmount: "5000" }, /must be a number/], [{ fellowshipAmount: 1e12 }, /more than/],
    [{ awardDetails: text(5001) }, /5000 characters/],
    [{ papersPublished: "none" }, /must be a list/], [{ papersPublished: [1] }, /entry 1 is not valid/], [{ papersPublished: Array.from({ length: 101 }, () => ({ title: "P" })) }, /at most 100/],
    [{ papersPublished: [{ title: { x: 1 } }] }, /not allowed|must be text/], [{ papersPublished: [{ title: text(1001) }] }, /longer than|1000/], [{ papersPublished: [{ paperUrl: "javascript:alert(1)" }] }, /http/],
    [{ patents: [{ proofUrl: "vbscript:x" }] }, /http/], [{ patents: Array.from({ length: 101 }, () => ({ patentTitle: "T" })) }, /at most 100/],
  ])("refuses %j", (body, message) => expect(validatePhdInput(body as never)).toMatch(message));

  it("boundaries: 200-character name, 100 papers, 60 years, year 1950 and 2100", () => {
    expect(validatePhdInput({ scholarName: text(200) })).toBeNull();
    expect(validatePhdInput({ papersPublished: Array.from({ length: 100 }, () => ({ title: "P" })) })).toBeNull();
    expect(validatePhdInput({ yearsCompleted: 60 })).toBeNull();
    expect(validatePhdInput({ yearsCompleted: 0 })).toBeNull();
    expect(validatePhdInput({ yearOfAllocation: "1950" })).toBeNull();
    expect(validatePhdInput({ yearOfAllocation: "2100" })).toBeNull();
  });
  it("accepts what the form really sends: omitted enums, null numbers, empty strings", () => {
    expect(validatePhdInput({ recognizedSupervisor: "JNTUK", guideStatus: "SUPERVISOR", scholarName: "Ab", yearsCompleted: null, fellowshipAmount: undefined, dateOfAward: "", fellowshipType: "", allotmentOrderUrl: "" })).toBeNull();
  });
  it("an existing record's legacy values pass unchanged, but cannot be changed to another bad value", () => {
    const stored = { scholarPhone: "n/a", yearOfAllocation: "22-23", allotmentOrderUrl: "ftp://old/x", papersPublished: [{ title: text(1500) }] };
    expect(validatePhdInput({ ...stored, scholarName: "Renamed" }, stored)).toBeNull();
    expect(validatePhdInput({ ...stored, scholarPhone: "none" }, stored)).toMatch(/Phone/);
  });
});

describe("validateResearchServiceInput", () => {
  const OK = {
    serviceType: "CONFERENCE", organized: "YES", eventType: "NATIONAL", eventNature: "HYBRID", fundNature: "EXTERNAL_GRANT", title: "ICAI 2026", convenersCount: 2,
    conveners: [{ name: "A", department: "CSE", type: "Convener" }], committeeMembersCount: 5, committeeMembers: [{ name: "B", department: "ECE" }], noOfDays: 3, academicYear: "2025-26",
    startDate: "2026-01-10", endDate: "2026-01-12", amountSanctioned: 100000, amountReceived: 90000, expenditureMade: 85000, brochureUrl: "https://x.org/b", resourcePersonsCount: 1,
    resourcePersons: [{ name: "R", affiliation: "IIT", phone: "9999999999" }], papersReceived: 100, papersAccepted: 40, conferenceProceedingsLink: "doi.org/10.1/x",
  };
  it("accepts a complete record, a reviewer record and an editor record", () => {
    expect(validateResearchServiceInput(OK)).toBeNull();
    expect(validateResearchServiceInput({ serviceType: "REVIEWER", reviewerType: "JOURNAL", reviewerPublicationName: "J", reviewerReviewDate: "2026-02-01", reviewerCertificateUrl: "https://x.org/c" })).toBeNull();
    expect(validateResearchServiceInput({ serviceType: "EDITOR", editorialRole: "CHIEF_EDITOR", editorPublicationType: "JOURNAL", editorScope: "INTERNATIONAL", editorPapersChaptersHandled: 12, editorRemarks: "ok" })).toBeNull();
  });
  it.each([
    [{ serviceType: "PARTY" }, /Service Type/], [{ serviceType: 5 }, /Service Type/], [{ serviceType: {} }, /Service Type/], [{ organized: "MAYBE" }, /Organized/], [{ eventType: "LOCAL" }, /Event Type/],
    [{ eventNature: "TELEPATHIC" }, /Event Nature/], [{ fundNature: "LOTTERY" }, /Nature of Fund/], [{ reviewerType: "BLOG" }, /Reviewer Type/], [{ editorialRole: "KING" }, /Editorial Role/],
    [{ editorPublicationType: "ZINE" }, /Publication Type/], [{ editorScope: "LOCAL" }, /Scope/],
    [{ title: text(1001) }, /1000 characters/], [{ title: ["x"] }, /must be text/],
    [{ academicYear: "year" }, /2025-26/], [{ startDate: "2026-02-30" }, /valid date/], [{ endDate: "never" }, /valid date/], [{ reviewerReviewDate: "x" }, /valid date/],
    [{ startDate: "2026-03-10", endDate: "2026-03-01" }, /End Date cannot be before/], [{ startDate: "10-03-2026", endDate: "01-03-2026" }, /End Date cannot be before/],
    [{ amountSanctioned: -1 }, /less than 0/], [{ amountReceived: "100" }, /must be a number/], [{ expenditureMade: 1e12 }, /more than/], [{ amountSanctioned: null, amountReceived: "NaN" }, /must be a number/],
    [{ noOfDays: 3651 }, /more than/], [{ noOfDays: 1.5 }, /whole number/], [{ convenersCount: -2 }, /less than 0/], [{ papersAccepted: 1_000_001 }, /more than/],
    [{ brochureUrl: "javascript:alert(1)" }, /http/], [{ sanctionedLetterUrl: "data:text/html,x" }, /http/], [{ editorPublicationUrl: "file:///x" }, /http/], [{ conferenceProceedingsLink: "vbscript:x" }, /http/],
    [{ conveners: "A" }, /must be a list/], [{ conveners: Array.from({ length: 101 }, () => ({ name: "A" })) }, /at most 100/], [{ committeeMembers: Array.from({ length: 301 }, () => ({ name: "A" })) }, /at most 300/],
    [{ resourcePersons: Array.from({ length: 201 }, () => ({ name: "A" })) }, /at most 200/], [{ conveners: [{ name: { a: 1 } }] }, /not allowed|must be text/], [{ resourcePersons: [{ phone: text(31) }] }, /30 characters/],
    [{ editorResponsibilities: text(5001) }, /5000 characters/], [{ rejectionReason: text(2001) }, /2000 characters/],
  ])("refuses %j", (body, message) => expect(validateResearchServiceInput(body as never)).toMatch(message));

  it("boundaries: equal start and end date, 100 conveners, 3650 days, 0 amounts", () => {
    expect(validateResearchServiceInput({ startDate: "2026-03-01", endDate: "2026-03-01" })).toBeNull();
    expect(validateResearchServiceInput({ conveners: Array.from({ length: 100 }, () => ({ name: "A" })) })).toBeNull();
    expect(validateResearchServiceInput({ noOfDays: 3650, amountSanctioned: 0 })).toBeNull();
  });
  it("legacy values already stored are not re-judged", () => {
    const stored = { academicYear: "2025 academic", brochureUrl: "ftp://old/x", startDate: "10/01/2026" };
    expect(validateResearchServiceInput({ ...stored, title: "Edited" }, stored)).toBeNull();
  });
});

describe("validateSeedFundingInput", () => {
  const OK = {
    title: "Seed project", durationMonths: 12, objectives: "Build it", tentativeOutcomes: "Papers", piName: "Dr PI", piDepartment: "CSE", studentsInvolvedCount: 2,
    students: [{ name: "S", department: "CSE", regdNumber: "R1", yearOfStudy: "3" }], projectStatus: "COMPLETED", dateSanctioned: "2025-01-01", dateOfStart: "2025-02-01", financialYearOfStart: "2025-26",
    totalAmountSanctioned: 500000, recurringAmount: 200000, nonRecurringAmount: 300000, equipmentProcured: [{ name: "Laptop", makeModel: "X", softwareOrHardware: "Hardware", amount: 80000, purpose: "Dev" }],
    papersPublished: [{ title: "P", journalOrConference: "J" }], patents: [{ applicationNo: "A1", patentTitle: "T", status: "Filed" }], studentsProjectsUG: 3, progressReportUrl: "https://x.org/r",
  };
  it("accepts a full record", () => expect(validateSeedFundingInput(OK)).toBeNull());
  it.each([
    [{ projectStatus: "DONE" }, /Project Status/], [{ projectStatus: 1 }, /Project Status/], [{ title: 5 }, /Title must be text/], [{ title: text(1001) }, /1000/], [{ objectives: text(5001) }, /5000/],
    [{ piName: { a: 1 } }, /PI Name must be text/], [{ piName: text(201) }, /200/], [{ durationMonths: -1 }, /less than 0/], [{ durationMonths: 601 }, /more than 600/], [{ durationMonths: "12" }, /must be a number/],
    [{ dateSanctioned: "31-02-2025" }, /valid date/], [{ dateOfStart: "soon" }, /valid date/], [{ financialYearOfStart: "FY" }, /2025-26/],
    [{ totalAmountSanctioned: -5 }, /less than 0/], [{ recurringAmount: "5" }, /must be a number/], [{ nonRecurringAmount: 1e12 }, /more than/],
    [{ students: "none" }, /must be a list/], [{ students: Array.from({ length: 201 }, () => ({ name: "S" })) }, /at most 200/], [{ students: [{ name: text(201) }] }, /200|longer/],
    [{ equipmentProcured: Array.from({ length: 201 }, () => ({ name: "E" })) }, /at most 200/], [{ equipmentProcured: [{ amount: -1 }] }, /less than 0/], [{ equipmentProcured: [{ amount: "5" }] }, /must be a number|not allowed/],
    [{ papersPublished: [{ paperUrl: "javascript:alert(1)" }] }, /http/], [{ patents: [{ proofUrl: "data:text/html,x" }] }, /http/], [{ papersPublished: Array.from({ length: 201 }, () => ({ title: "P" })) }, /at most 200/],
    [{ studentsProjectsUG: -1 }, /less than 0/], [{ studentsTrainedCount: 1.5 }, /whole number/], [{ studentsInvolvedCount: 1001 }, /more than/],
    [{ progressReportUrl: "javascript:alert(1)" }, /http/], [{ utilizationCertificateUrl: "file:///x" }, /http/],
  ])("refuses %j", (body, message) => expect(validateSeedFundingInput(body as never)).toMatch(message));
  it("boundaries: 600 months, 200 students, zero amount", () => {
    expect(validateSeedFundingInput({ durationMonths: 600, totalAmountSanctioned: 0 })).toBeNull();
    expect(validateSeedFundingInput({ students: Array.from({ length: 200 }, () => ({ name: "S" })) })).toBeNull();
  });
});

describe("validateResearchProfileInput", () => {
  const OK = { orcidId: "0000-0002-1825-0097", scopusAuthorId: "57200000000", researcherId: "A-1234-2008", googleScholarId: "abcDEF123xyz", irinsProfile: "https://vwu.irins.org/profile/123" };
  it("accepts a full profile, a single ID, and an ORCID given as a link or ending in X", () => {
    expect(validateResearchProfileInput(OK)).toBeNull();
    expect(validateResearchProfileInput({ scopusAuthorId: "57200000000" })).toBeNull();
    expect(validateResearchProfileInput({ orcidId: "https://orcid.org/0000-0002-1694-233X" })).toBeNull();
    expect(validateResearchProfileInput({ irinsProfile: "vwu.irins.org/p/1" })).toBeNull();
  });
  it.each([
    [{}, /at least one researcher ID/], [{ orcidId: "", scopusAuthorId: "  " }, /at least one researcher ID/],
    [{ orcidId: 123 }, /ORCID iD must be text/], [{ scopusAuthorId: { a: 1 } }, /Scopus Author ID must be text/], [{ googleScholarId: ["x"] }, /must be text/], [{ researcherId: true }, /must be text/],
    [{ orcidId: "1234" }, /0000-0000-0000-0000/], [{ orcidId: "0000-0000-0000-00000" }, /0000-0000-0000-0000/],
    [{ scopusAuthorId: text(101) }, /100 characters/], [{ googleScholarId: text(201) }, /200 characters/],
    [{ irinsProfile: "javascript:alert(1)" }, /http/], [{ irinsProfile: "data:text/html,x" }, /http/], [{ irinsProfile: `https://x.org/${text(2100)}` }, /2048/],
    [{ scopusAuthorId: "5720\u0000" }, /not allowed/],
  ])("refuses %j", (body, message) => expect(validateResearchProfileInput(body as never)).toMatch(message));
  it("a stored value in an old format can stay while another field is edited", () => {
    const stored = { orcidId: "orcid-pending", scopusAuthorId: "1" };
    expect(validateResearchProfileInput({ ...stored, scopusAuthorId: "57200000000" }, stored)).toBeNull();
    expect(validateResearchProfileInput({ orcidId: "still-wrong", scopusAuthorId: "1" }, stored)).toMatch(/ORCID/);
  });
});

describe("validateCitationMetricsInput", () => {
  const OK = { totalCitations: 1200, hIndex: 14, citationsExcludingSelf: "1100", hIndexExcludingSelf: " 13 " };
  it("accepts whole numbers as numbers or numeric text, including 0", () => {
    expect(validateCitationMetricsInput(OK)).toBeNull();
    expect(validateCitationMetricsInput({ totalCitations: 0, hIndex: 0, citationsExcludingSelf: "0", hIndexExcludingSelf: 0 })).toBeNull();
    expect(validateCitationMetricsInput({ ...OK, totalCitations: 100_000_000 })).toBeNull();
  });
  it.each([
    [{ totalCitations: undefined }, /required and must be valid numbers/], [{ hIndex: "" }, /required and must be valid numbers/], [{ hIndex: null }, /required and must be valid numbers/],
    [{ totalCitations: "abc" }, /Total Citations must be a whole number/], [{ totalCitations: "Infinity" }, /whole number/], [{ totalCitations: "1e3" }, /whole number/], [{ totalCitations: "12.5" }, /whole number/],
    [{ totalCitations: 12.5 }, /whole number/], [{ hIndex: true }, /h-index must be a whole number/], [{ hIndex: [] }, /whole number/], [{ hIndex: [5] }, /whole number/], [{ hIndex: {} }, /whole number/],
    [{ citationsExcludingSelf: -1 }, /less than 0|whole number/], [{ citationsExcludingSelf: "-1" }, /whole number/], [{ hIndexExcludingSelf: 100_000_001 }, /more than 100,000,000|more than 10,00,00,000/],
    [{ totalCitations: Number.MAX_SAFE_INTEGER }, /more than/], [{ hIndex: "1234567890" }, /whole number/],
  ])("refuses %j", (over, message) => expect(validateCitationMetricsInput({ ...OK, ...over })).toMatch(message));
  it("citationNumber", () => {
    expect(citationNumber(" 7 ")).toBe(7);
    expect(citationNumber(7)).toBe(7);
    for (const bad of ["", "7.5", "-7", "x", 7.5, NaN, Infinity, null, true]) expect(citationNumber(bad)).toBeNull();
  });
});

describe("validateDecisionInput", () => {
  it("accepts a decision and a bounded reason; refuses anything else", () => {
    expect(validateDecisionInput({ decision: "APPROVED" })).toBeNull();
    expect(validateDecisionInput({ decision: "REJECTED", rejectionReason: "No" })).toBeNull();
    expect(validateDecisionInput({ decision: "MAYBE" })).toMatch(/Decision/);
    expect(validateDecisionInput({ decision: "REJECTED", rejectionReason: { a: 1 } })).toMatch(/Reason must be text/);
    expect(validateDecisionInput({ decision: "REJECTED", rejectionReason: text(2001) })).toMatch(/2000/);
  });
});
