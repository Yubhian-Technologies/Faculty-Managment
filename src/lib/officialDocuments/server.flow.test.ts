import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFs } from "@/lib/testing/fakeFirestore.testutil";
import { emptyRecipients } from "./rules";

// The document flow against an in-memory Firestore: who is reached (seats included), what an inbox keeps, who may be a
// sender, and the checks on approving, taking back and withdrawing.

const audit = vi.fn(async () => true);
vi.mock("@/lib/notify", () => ({ notify: vi.fn(async () => undefined), notifyRole: vi.fn(async () => undefined), batchNotify: vi.fn(async () => undefined) }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: (...a: unknown[]) => (audit as (...x: unknown[]) => Promise<boolean>)(...a) }));

import { inbox, senderHolders, transition, DocumentError } from "./server";
import { resolveRecipients } from "./recipients";

const C = "c1";
const P = `colleges/${C}`;
const spec = (roles: string[]) => ({ ...emptyRecipients(), roles });
const published = (id: string, roles: string[], at: string) => [`${P}/officialDocuments/${id}`, {
  kind: "CIRCULAR", status: "PUBLISHED", title: id, refNo: id, date: "2026-12-01", blocks: [{ type: "paragraph", text: "x" }], to: spec(roles), copyTo: emptyRecipients(),
  toLabels: [], copyToLabels: [], signatory: { name: "A", designation: "Principal" }, createdBy: "o", createdByName: "O", version: 1, history: [], createdAt: at, updatedAt: at, publishedAt: at,
}] as const;

beforeEach(() => { audit.mockClear(); });

describe("recipients", () => {
  it("reach a person through a seat they hold, as the inbox does", async () => {
    const { firestore } = fakeFs({ [`${P}/users/u1`]: { role: "PANEL_MEMBER", seatRoles: ["HOD"], department: "CSE", isActive: true }, [`${P}/users/u2`]: { role: "PANEL_MEMBER", isActive: true } });
    const r = await resolveRecipients(firestore, C, spec(["HOD"]));
    expect(r.uids).toEqual(["u1"]);
  });
});

describe("inbox", () => {
  it("keeps an old document addressed to the person when many newer ones are for others", async () => {
    const seed: Record<string, Record<string, unknown>> = { [`${P}/users/me`]: { role: "HOD", department: "CSE", isActive: true } };
    for (let i = 0; i < 230; i++) { const [k, v] = published(`new${i}`, ["LIBRARY"], `2026-12-${String(1 + (i % 28)).padStart(2, "0")}T10:00:00Z`); seed[k] = { ...v }; }
    const [k, v] = published("old", ["HOD"], "2025-01-01T10:00:00Z"); seed[k] = { ...v };
    const { firestore } = fakeFs(seed);
    const docs = await inbox(firestore, C, { uid: "me", role: "HOD", roles: ["HOD"] });
    expect(docs.map((d) => d.id)).toEqual(["old"]);
  });
});

describe("sender holders", () => {
  it("leaves out someone who has resigned", async () => {
    const { firestore } = fakeFs({
      [`${P}/users/p1`]: { role: "PRINCIPAL", name: "Gone", isActive: true }, [`${P}/users/p2`]: { role: "PRINCIPAL", name: "Here", isActive: true },
      [`${P}/facultyMembers/f1`]: { userUid: "p1", status: "RESIGNED" },
    });
    expect(await senderHolders(firestore, C, "PRINCIPAL")).toEqual(["Here"]);
  });
});

describe("transitions", () => {
  const base = { kind: "CIRCULAR", title: "T", refNo: "R1", date: "2026-12-01", senderRole: "PRINCIPAL", signatory: { name: "A", designation: "Principal" }, createdBy: "o", createdByName: "O", to: spec(["HOD"]), copyTo: emptyRecipients(), history: [] };
  const principal = { uid: "p", name: "Principal", held: ["PRINCIPAL"] };
  const office = { uid: "o", name: "Office", held: ["COLLEGE_OFFICE"] };

  it("approves only the version the sender saw, then lets the office take it back", async () => {
    const { firestore } = fakeFs({ [`${P}/officialDocuments/d1`]: { ...base, status: "PENDING_APPROVAL", version: 3 } });
    await expect(transition(firestore, C, "d1", "APPROVE", principal, {})).rejects.toMatchObject({ code: "VERSION_NEEDED" });
    await expect(transition(firestore, C, "d1", "APPROVE", principal, { version: 2 })).rejects.toMatchObject({ code: "STALE", status: 409 });
    const approved = await transition(firestore, C, "d1", "APPROVE", principal, { version: 3 });
    expect(approved.status).toBe("APPROVED");
    expect(audit).toHaveBeenCalledWith(expect.anything(), C, expect.objectContaining({ action: "DOCUMENT_APPROVED", targetId: "d1" }));
    const back = await transition(firestore, C, "d1", "WITHDRAW_FROM_APPROVAL", office, {});
    expect(back.status).toBe("DRAFT");
    expect(back.decidedByName).toBeNull();
    expect(audit).toHaveBeenCalledWith(expect.anything(), C, expect.objectContaining({ action: "DOCUMENT_TAKEN_BACK_FOR_CHANGES" }));
  });

  it("does not let the office approve, and needs a reason to withdraw", async () => {
    const { firestore } = fakeFs({ [`${P}/officialDocuments/d2`]: { ...base, status: "PENDING_APPROVAL", version: 1 }, [`${P}/officialDocuments/d3`]: { ...base, status: "PUBLISHED", version: 1 } });
    await expect(transition(firestore, C, "d2", "APPROVE", office, { version: 1 })).rejects.toBeInstanceOf(DocumentError);
    await expect(transition(firestore, C, "d3", "WITHDRAW", office, {})).rejects.toThrow(/reason/i);
    const w = await transition(firestore, C, "d3", "WITHDRAW", office, { remarks: "Wrong date" });
    expect(w.status).toBe("WITHDRAWN");
    expect(w.withdrawnReason).toBe("Wrong date");
  });
});
