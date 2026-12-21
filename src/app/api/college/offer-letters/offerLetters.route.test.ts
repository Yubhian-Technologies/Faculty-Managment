import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore, role: "COLLEGE_OFFICE" }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "office1", role: h.role }) }));
vi.mock("@/lib/firestore/offerLetterCc", () => ({ resolveOfferLetterCcEmails: async () => ({ ccEmails: ["p@x.in"], hodUid: "hod1", position: "Lecturer" }) }));

import { POST as postOffer } from "./route";
import { PATCH as patchOffer } from "./[id]/route";
import { POST as postAppointment } from "../appointment-letters/route";

const offerBody = (over: Record<string, unknown> = {}) => ({
  candidateId: "cand1", batchId: "b1", candidateName: "Asha Rao", designation: "Assistant Professor", department: "CSE",
  joiningDate: "2027-01-10", ctcAnnual: 600000, ...over,
});
const post = (body: unknown) => postOffer(new Request("http://x", { method: "POST", body: JSON.stringify(body) }));
const patch = (id: string, body: unknown) =>
  patchOffer(new Request("http://x", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
const appoint = (over: Record<string, unknown> = {}) =>
  postAppointment(new Request("http://x", { method: "POST", body: JSON.stringify({ candidateId: "cand1", batchId: "b1", candidateName: "Asha Rao", designation: "Assistant Professor", department: "CSE", joiningDate: "2027-01-10", ...over }) }));
const keys = (prefix: string) => [...h.db.docs.keys()].filter((k) => k.startsWith(prefix));

const approvedApp = { candidateId: "cand1", batchId: "b1", status: "APPROVED", currentStage: "DECISION", negotiatedSalary: 600000, dateOfJoining: "2027-01-10", termsAndConditions: ["Probation 6 months"] };

beforeEach(() => {
  h.role = "COLLEGE_OFFICE";
  h.db = new FakeFirestore({
    "colleges/c1/users/office1": { name: "Office One" },
    "colleges/c1/candidates/cand1": { name: "Asha Rao", bioDataSubmitted: true },
    "colleges/c1/candidateApplications/app1": approvedApp,
  });
});

describe("POST /offer-letters", () => {
  it("sends the offer, snapshots the Principal's terms, notifies the HOD and audits it", async () => {
    const res = await post(offerBody());
    expect(res.status).toBe(200);
    const { id } = (await res.json()) as { id: string };
    const offer = h.db.get(`colleges/c1/offerLetters/${id}`)!;
    expect(offer).toMatchObject({ status: "SENT", applicationId: "app1", offeredTerms: ["Probation 6 months"], ctcAnnual: 600000, generatedByUid: "office1" });
    expect(offer.deviation).toBeUndefined();
    expect(keys("colleges/c1/notifications/")).toHaveLength(1);
    expect([...h.db.docs.entries()].filter(([k]) => k.startsWith("colleges/c1/auditLogs/")).map(([, v]) => v.action)).toEqual(["OFFER_LETTER_GENERATED"]);
  });

  it("refuses a candidate the Principal has not approved in that batch", async () => {
    h.db.docs.set("colleges/c1/candidateApplications/app1", { ...approvedApp, status: "PENDING", currentStage: "DEMO" });
    const res = await post(offerBody());
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe("NOT_APPROVED");
    expect(keys("colleges/c1/offerLetters/")).toHaveLength(0);
  });

  it("refuses an offer for another batch than the candidate's", async () => {
    expect((await post(offerBody({ batchId: "other" }))).status).toBe(409);
  });

  it("returns the first offer for a repeat request instead of creating a second", async () => {
    const first = (await (await post(offerBody())).json()) as { id: string };
    const again = (await (await post(offerBody())).json()) as { id: string; existing?: boolean };
    expect(again).toMatchObject({ id: first.id, existing: true });
    expect(keys("colleges/c1/offerLetters/")).toHaveLength(1);
  });

  it("never lets two simultaneous requests create two offers", async () => {
    const results = await Promise.all([post(offerBody()), post(offerBody())]);
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(keys("colleges/c1/offerLetters/")).toHaveLength(1);
  });

  it("refuses once the candidate has accepted, but allows a new offer after a rejection", async () => {
    h.db.docs.set("colleges/c1/offerLetters/o1", { candidateId: "cand1", batchId: "b1", status: "ACCEPTED" });
    expect((await post(offerBody())).status).toBe(409);
    h.db.docs.set("colleges/c1/offerLetters/o1", { candidateId: "cand1", batchId: "b1", status: "REJECTED" });
    expect((await post(offerBody())).status).toBe(200);
    expect(keys("colleges/c1/offerLetters/")).toHaveLength(2);
  });

  it("still needs the bio-data form and an existing candidate", async () => {
    h.db.docs.set("colleges/c1/candidates/cand1", { name: "Asha Rao", bioDataSubmitted: false });
    expect((await post(offerBody())).status).toBe(409);
    expect((await post(offerBody({ candidateId: "ghost" }))).status).toBe(404);
  });

  it("flags a CTC that differs from the negotiated one, with the reason given", async () => {
    const { id } = (await (await post(offerBody({ ctcAnnual: 650000, deviationReason: "Revised by Principal" }))).json()) as { id: string };
    expect(h.db.get(`colleges/c1/offerLetters/${id}`)!.deviation).toMatchObject({ negotiatedSalary: 600000, reason: "Revised by Principal" });
  });

  it("answers 400 for missing fields", async () => {
    expect((await post(offerBody({ ctcAnnual: 0 }))).status).toBe(400);
  });
});

describe("PATCH /offer-letters/[id]", () => {
  beforeEach(() => {
    h.db.docs.set("colleges/c1/offerLetters/o1", { candidateId: "cand1", batchId: "b1", status: "SENT" });
  });

  it("no longer reopens a decided offer", async () => {
    h.db.docs.set("colleges/c1/offerLetters/o1", { candidateId: "cand1", batchId: "b1", status: "ACCEPTED" });
    const res = await patch("o1", { status: "SENT" });
    expect(res.status).toBe(409);
    expect(h.db.get("colleges/c1/offerLetters/o1")!.status).toBe("ACCEPTED");
  });

  it("still moves an open offer between DRAFT and SENT", async () => {
    expect((await patch("o1", { status: "DRAFT" })).status).toBe(200);
    expect(h.db.get("colleges/c1/offerLetters/o1")!.status).toBe("DRAFT");
  });

  it("records a staff acceptance once, with an audit entry", async () => {
    expect((await patch("o1", { status: "ACCEPTED", confirmedDateOfJoining: "2027-01-12" })).status).toBe(200);
    expect(h.db.get("colleges/c1/offerLetters/o1")).toMatchObject({ status: "ACCEPTED", candidateConfirmedJoiningDate: "2027-01-12", respondedBy: "office1" });
    expect((await patch("o1", { status: "REJECTED" })).status).toBe(409);
    expect([...h.db.docs.entries()].some(([k, v]) => k.startsWith("colleges/c1/auditLogs/") && v.action === "OFFER_RESPONSE_RECORDED_BY_STAFF")).toBe(true);
  });

  it("answers 404 for an unknown offer", async () => {
    expect((await patch("nope", { status: "SENT" })).status).toBe(404);
  });
});

describe("POST /appointment-letters", () => {
  beforeEach(() => {
    h.role = "PRINCIPAL";
    h.db.docs.set("colleges/c1/offerLetters/o1", { candidateId: "cand1", batchId: "b1", status: "ACCEPTED" });
    h.db.docs.set("colleges/c1/candidateApplications/app1", { ...approvedApp, joiningLetterUrl: "https://x/joining.pdf", documentVerification: { allVerified: true } });
  });

  it("writes the letter once the offer is accepted and the joining letter is on file", async () => {
    const res = await appoint();
    expect(res.status).toBe(200);
    expect(keys("colleges/c1/appointmentLetters/")).toHaveLength(1);
  });

  it("is written once, even for two simultaneous requests", async () => {
    const results = await Promise.all([appoint(), appoint()]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(keys("colleges/c1/appointmentLetters/")).toHaveLength(1);
  });

  it("needs an accepted offer", async () => {
    h.db.docs.set("colleges/c1/offerLetters/o1", { candidateId: "cand1", batchId: "b1", status: "SENT" });
    expect((await appoint()).status).toBe(409);
  });

  it("needs the joining letter and verified documents", async () => {
    h.db.docs.set("colleges/c1/candidateApplications/app1", approvedApp);
    expect(((await (await appoint()).json()) as { code: string }).code).toBe("JOINING_LETTER_MISSING");
    h.db.docs.set("colleges/c1/candidateApplications/app1", { ...approvedApp, joiningLetterUrl: "u", documentVerification: { allVerified: false } });
    expect(((await (await appoint()).json()) as { code: string }).code).toBe("DOCS_NOT_VERIFIED");
    expect(keys("colleges/c1/appointmentLetters/")).toHaveLength(0);
  });
});
