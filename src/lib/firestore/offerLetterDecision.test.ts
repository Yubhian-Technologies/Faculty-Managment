import { describe, expect, it } from "vitest";
import { fakeFs } from "@/lib/testing/fakeFirestore.testutil";
import { isActiveApplication } from "@/lib/hiring/applicationState";
import { applyOfferDecision } from "./offerLetterDecision";

const seed = () => ({
  "colleges/c1/offerLetters/o1": { candidateId: "cand1", batchId: "b1", status: "SENT" },
  "colleges/c1/candidates/cand1": { name: "A" },
  "colleges/c1/candidateApplications/a1": { candidateId: "cand1", batchId: "b1", status: "APPROVED", vacancyRequestId: "v1" },
  "colleges/c1/vacancyRequests/v1": { requiredCount: 0 },
});

describe("declined offer", () => {
  it("reopens the post and frees the candidate, once", async () => {
    const { db, firestore } = fakeFs(seed());
    expect(await applyOfferDecision(firestore, "c1", "o1", { decision: "REJECTED", respondedBy: "CANDIDATE" })).toBe("applied");
    expect(await applyOfferDecision(firestore, "c1", "o1", { decision: "REJECTED", respondedBy: "CANDIDATE" })).toBe("already_responded");
    expect(db.get("colleges/c1/vacancyRequests/v1")?.requiredCount).toBe(1);
    expect(isActiveApplication(db.get("colleges/c1/candidateApplications/a1")!)).toBe(false);
  });

  it("an accepted offer changes neither", async () => {
    const { db, firestore } = fakeFs(seed());
    await applyOfferDecision(firestore, "c1", "o1", { decision: "ACCEPTED", respondedBy: "CANDIDATE" });
    expect(db.get("colleges/c1/vacancyRequests/v1")?.requiredCount).toBe(0);
    expect(isActiveApplication(db.get("colleges/c1/candidateApplications/a1")!)).toBe(true);
  });
});
