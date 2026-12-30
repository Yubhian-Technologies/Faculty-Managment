import { describe, expect, it } from "vitest";
import { postStatus } from "./postStatus";

const vacancy = { id: "v1", status: "APPROVED" as const, requiredCount: 1 };
const batch = { id: "b1", currentPhase: "INTERVIEW_READY" as const, applicationIds: ["a1"] };
const cand = { id: "a1", isShortlisted: true, status: "SHORTLISTED", bioDataSubmitted: true };

describe("postStatus", () => {
  it("walks the candidate stage", () => {
    expect(postStatus({ vacancy, batch: null }).action?.label).toBe("Add Candidate");
    expect(postStatus({ vacancy, batch: null, candidates: [{ ...cand, isShortlisted: false }] }).action?.label).toBe("Shortlist Candidates");
    expect(postStatus({ vacancy, batch: null, candidates: [cand] }).action?.label).toBe("Schedule Interview");
  });
  it("treats a rejected interview plan as no plan", () => {
    expect(postStatus({ vacancy, batch: { ...batch, status: "REJECTED" }, candidates: [cand] }).action?.label).toBe("Schedule Interview");
  });
  it("waits on candidates until bio-data is in, and never sends the HOD to the demo screen from the list", () => {
    expect(postStatus({ vacancy, batch, candidates: [{ ...cand, bioDataSubmitted: false }] }).waitingOn).toBe("Candidates");
    expect(postStatus({ vacancy, batch: { ...batch, hiringMode: "ONLINE" }, candidates: [cand] }).action?.href).toBe("/hod/batches/b1");
  });
  it("reopens a post after a declined offer", () => {
    const done = { ...batch, currentPhase: "COMPLETED" as const };
    const declined = { ...cand, status: "APPROVED", offerDeclined: true };
    expect(postStatus({ vacancy, batch: done, candidates: [declined] })).toMatchObject({ stage: 2, waitingOn: "You" });
    expect(postStatus({ vacancy: { ...vacancy, requiredCount: 0 }, batch: done, candidates: [declined] }).waitingOn).toBe("College Office");
  });
});
