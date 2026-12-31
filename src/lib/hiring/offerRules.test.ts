import { describe, expect, it } from "vitest";
import { checkAppointmentIssue, checkOfferIssue, checkOfferStatusChange, type ApplicationFacts } from "./offerRules";

const approved: ApplicationFacts = { id: "a1", status: "APPROVED", currentStage: "DECISION", negotiatedSalary: 600000, dateOfJoining: "2027-01-10" };
const base = { applications: [approved], offers: [], bioDataSubmitted: true, ctcAnnual: 600000, joiningDate: "2027-01-10" };

describe("checkOfferIssue", () => {
  it("creates an offer for an approved candidate with the negotiated terms", () => {
    expect(checkOfferIssue(base)).toEqual({ ok: true, kind: "create", applicationId: "a1" });
  });

  it("refuses a candidate who is not approved, or has no application in the batch", () => {
    for (const applications of [[], [{ id: "a1", status: "PENDING", currentStage: "DEMO" }], [{ id: "a1", status: "APPROVED", currentStage: "INTERVIEW" }]]) {
      expect(checkOfferIssue({ ...base, applications })).toMatchObject({ ok: false, status: 409, code: "NOT_APPROVED" });
    }
  });

  it("returns the open offer instead of a second one (double click, two users)", () => {
    for (const status of ["SENT", "DRAFT", "GENERATED"]) {
      expect(checkOfferIssue({ ...base, offers: [{ id: "o1", status }] })).toEqual({ ok: true, kind: "existing", offerId: "o1" });
    }
  });

  it("refuses once the candidate accepted", () => {
    expect(checkOfferIssue({ ...base, offers: [{ id: "o1", status: "ACCEPTED" }] })).toMatchObject({ ok: false, code: "OFFER_ACCEPTED" });
  });

  it("allows a new offer after the earlier one was rejected", () => {
    expect(checkOfferIssue({ ...base, offers: [{ id: "o1", status: "REJECTED" }] })).toMatchObject({ ok: true, kind: "create" });
  });

  it("needs the bio-data form", () => {
    expect(checkOfferIssue({ ...base, bioDataSubmitted: false })).toMatchObject({ ok: false, code: "BIO_DATA_PENDING" });
  });

  it("flags, but allows, a CTC or joining date that differs from the negotiated terms", () => {
    expect(checkOfferIssue({ ...base, ctcAnnual: 700000 })).toMatchObject({ ok: true, deviation: { negotiatedSalary: 600000 } });
    expect(checkOfferIssue({ ...base, joiningDate: "2027-02-01" })).toMatchObject({ ok: true, deviation: { negotiatedJoining: "2027-01-10" } });
  });

  it("compares joining dates by day, whatever time part the client sends", () => {
    expect(checkOfferIssue({ ...base, joiningDate: "2027-01-10T00:00:00.000Z" })).toEqual({ ok: true, kind: "create", applicationId: "a1" });
  });

  it("does not flag older applications that never recorded negotiated terms", () => {
    const legacy = { id: "a1", status: "APPROVED", currentStage: "DECISION" };
    expect(checkOfferIssue({ ...base, applications: [legacy], ctcAnnual: 1 })).toEqual({ ok: true, kind: "create", applicationId: "a1" });
  });
});

describe("checkOfferStatusChange", () => {
  it("moves between DRAFT and SENT", () => {
    expect(checkOfferStatusChange("DRAFT", "SENT")).toEqual({ ok: true });
    expect(checkOfferStatusChange("SENT", "DRAFT")).toEqual({ ok: true });
  });
  it("never reopens an accepted or rejected offer", () => {
    expect(checkOfferStatusChange("ACCEPTED", "SENT")).toMatchObject({ ok: false, status: 409, code: "OFFER_FINAL" });
    expect(checkOfferStatusChange("REJECTED", "DRAFT")).toMatchObject({ ok: false, status: 409 });
  });
  it("rejects other values", () => {
    expect(checkOfferStatusChange("SENT", "COMPLETED")).toMatchObject({ ok: false, status: 400 });
  });
});

describe("checkAppointmentIssue", () => {
  const ready = {
    offers: [{ id: "o1", status: "ACCEPTED" }],
    applications: [{ id: "a1", joiningLetterUrl: "https://x/y.pdf", documentVerification: { allVerified: true } }],
    appointments: [],
  };
  it("passes once the offer is accepted and the joining letter is on file", () => {
    expect(checkAppointmentIssue(ready)).toEqual({ ok: true });
  });
  it("passes for older applications with no verification record", () => {
    expect(checkAppointmentIssue({ ...ready, applications: [{ id: "a1", joiningLetterUrl: "u" }] })).toEqual({ ok: true });
  });
  it("needs an accepted offer", () => {
    expect(checkAppointmentIssue({ ...ready, offers: [{ id: "o1", status: "SENT" }] })).toMatchObject({ ok: false, code: "OFFER_NOT_ACCEPTED" });
    expect(checkAppointmentIssue({ ...ready, offers: [] })).toMatchObject({ ok: false, code: "OFFER_NOT_ACCEPTED" });
  });
  it("needs the joining letter and fully verified documents", () => {
    expect(checkAppointmentIssue({ ...ready, applications: [{ id: "a1" }] })).toMatchObject({ ok: false, code: "JOINING_LETTER_MISSING" });
    expect(checkAppointmentIssue({ ...ready, applications: [{ id: "a1", joiningLetterUrl: "u", documentVerification: { allVerified: false } }] })).toMatchObject({ ok: false, code: "DOCS_NOT_VERIFIED" });
  });
  it("is written once", () => {
    expect(checkAppointmentIssue({ ...ready, appointments: [{ id: "p1" }] })).toMatchObject({ ok: false, code: "APPOINTMENT_EXISTS" });
  });
});

describe("revised offer after a decline", () => {
  const base = {
    applications: [{ id: "a1", status: "APPROVED", currentStage: "DECISION", offerDeclinedAt: 1 }],
    offers: [{ id: "o1", status: "REJECTED" }], bioDataSubmitted: true, ctcAnnual: 100, joiningDate: "2027-01-01",
  };
  it("takes the post again while it is open", () => {
    expect(checkOfferIssue({ ...base, openPosts: 1 })).toMatchObject({ ok: true, kind: "create", retakesPost: true });
  });
  it("is refused once the post is filled or the candidate is elsewhere", () => {
    expect(checkOfferIssue({ ...base, openPosts: 0 })).toMatchObject({ ok: false, code: "POST_FILLED" });
    expect(checkOfferIssue({ ...base, openPosts: 1, activeElsewhere: true })).toMatchObject({ ok: false, code: "ATTACHED_ELSEWHERE" });
  });
});
