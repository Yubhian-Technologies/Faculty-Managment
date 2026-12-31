import { describe, expect, it } from "vitest";
import { cardStatus } from "./cardStatus";

type Input = Parameters<typeof cardStatus>[0];
const req = (status: Input["status"], payload: Partial<Input["payload"]> = {}): Input => ({ status, payload: { fromDate: "2026-12-21", toDate: "2027-04-13", ...payload } });
const open = (status: "PENDING" | "SUBMITTED" | "RETURNED", dueDate?: string) => req("APPROVED", { proofLater: true, afterProof: { status, files: [], dueDate } });
const at = { today: "2026-12-26", mine: true };

describe("cardStatus", () => {
  it("keeps a granted permission and a pending verification apart", () => {
    const s = cardStatus(open("PENDING", "2027-04-20"), at);
    expect(s.permission).toMatchObject({ value: "On Duty (Granted)", tone: "success", detail: "Active now, until 13/04/2027." });
    expect(s.verification).toMatchObject({ value: "Post-Event Proof Pending", tone: "warning" });
    expect(s.requirement).toMatchObject({ status: "Pending", dueDate: "2027-04-20", overdue: false, daysLeft: 115 });
  });

  it("does not call a permission active before it starts or after it ends", () => {
    expect(cardStatus(open("PENDING"), { ...at, today: "2026-12-01" }).permission.detail).toBe("Starts on 21/12/2026.");
    expect(cardStatus(open("PENDING"), { ...at, today: "2027-05-01" }).permission.detail).toContain("Ended on 13/04/2027");
  });

  it("is red only once the deadline has passed with nothing submitted", () => {
    expect(cardStatus(open("PENDING", "2027-04-20"), { ...at, today: "2027-04-20" }).requirement).toMatchObject({ overdue: false, daysLeft: 0 });
    expect(cardStatus(open("RETURNED", "2027-04-20"), { ...at, today: "2027-04-21" }).requirement).toMatchObject({ status: "Overdue", tone: "danger" });
    expect(cardStatus(open("SUBMITTED", "2027-04-20"), { ...at, today: "2027-04-21" }).requirement).toMatchObject({ status: "Submitted", overdue: false });
  });

  it("has no verification line or requirement when no proof is collected after the event", () => {
    const s = cardStatus(req("APPROVED"), at);
    expect([s.verification, s.requirement]).toEqual([null, null]);
  });

  it("never says granted for a request that is not approved", () => {
    for (const status of ["PENDING", "REJECTED", "CANCELLED", "REVOKED"] as const) {
      expect(cardStatus(req(status), at).permission.value).not.toContain("Granted)");
    }
  });
});

describe("cardStatus for a request still waiting after its event", () => {
  const waiting = { status: "PENDING" as const, payload: { fromDate: "2027-01-05", toDate: "2027-01-06" } };
  it("says the dates have passed, and only then", () => {
    expect(cardStatus(waiting, { today: "2027-01-06", mine: true, waitingFor: "HOD" }).permission).toMatchObject({ tone: "warning", detail: "Waiting for HOD to decide." });
    expect(cardStatus(waiting, { today: "2027-01-07", mine: true, waitingFor: "HOD" }).permission).toMatchObject({ tone: "danger", detail: "The dates have passed (06/01/2027). Waiting for HOD to decide." });
  });
});
