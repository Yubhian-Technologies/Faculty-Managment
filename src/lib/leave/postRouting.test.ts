import { describe, expect, it } from "vitest";
import type { Firestore } from "firebase-admin/firestore";
import { identitiesOf, lockedToAnotherPost, pickPostRule, resolvePostTarget, sanitizeLeavePostRouting } from "@/lib/leave/postRouting";

type Seat = { role: string; label: string; holderUid: string | null; isActive?: boolean };
const SEATS: Record<string, Seat> = {
  vc: { role: "PRINCIPAL", label: "Vice Chancellor", holderUid: "u-vc" },
  principal: { role: "PRINCIPAL", label: "Principal", holderUid: "u-pro" },
  provc: { role: "VICE_PRINCIPAL", label: "Pro Vice Chancellor", holderUid: "u-pro" },
  vp: { role: "VICE_PRINCIPAL", label: "Vice Principal", holderUid: "u-vp" },
  hodCse: { role: "HOD", label: "Head of Department - CSE", holderUid: "u-hod" },
  registrar: { role: "VICE_PRINCIPAL", label: "Registrar", holderUid: "u-reg" },
  empty: { role: "PRINCIPAL", label: "Dean of Nothing", holderUid: null },
};

const db = {
  collection: () => ({
    doc: () => ({
      collection: () => ({
        doc: (id: string) => ({ get: async () => ({ data: () => SEATS[id] }) }),
        where: (_f: string, _op: string, uid: string) => ({
          get: async () => ({ docs: Object.entries(SEATS).filter(([, s]) => s.holderUid === uid).map(([id, s]) => ({ id, data: () => s })) }),
        }),
      }),
    }),
  }),
} as unknown as Firestore;

const RULES = { "role:HOD": "seat:provc", "seat:vp": "seat:provc", "seat:provc": "AUTO", "seat:registrar": "AUTO" };

describe("leave approval by post", () => {
  it("sends an HOD's leave to the chosen post, with the status that matches its seat", async () => {
    expect(await resolvePostTarget(db, "c", "u-hod", ["PANEL_MEMBER", "HOD"], RULES))
      .toEqual({ kind: "POST", approverPost: { seatId: "provc", title: "Pro Vice Chancellor" }, stage: "VICE_PRINCIPAL" });
  });

  it("approves on submission for the posts set to it, on a Vice Principal seat too", async () => {
    expect(await resolvePostTarget(db, "c", "u-reg", ["VICE_PRINCIPAL"], RULES)).toMatchObject({ kind: "AUTO", title: "Registrar" });
    expect(await resolvePostTarget(db, "c", "u-pro", ["PRINCIPAL", "VICE_PRINCIPAL"], RULES)).toMatchObject({ kind: "AUTO" });
  });

  it("leaves everyone without a rule to the role routing", async () => {
    expect(await resolvePostTarget(db, "c", "u-faculty", ["PANEL_MEMBER"], RULES)).toBeNull();
    expect(await resolvePostTarget(db, "c", "u-hod", ["HOD"], {})).toBeNull();
  });

  it("never lets a junior post override a more senior one", () => {
    const ids = identitiesOf([{ id: "vp", role: "VICE_PRINCIPAL", label: "Vice Principal" }], ["VICE_PRINCIPAL", "HOD"], []);
    expect(pickPostRule(ids, { "role:HOD": "AUTO" })).toBeNull();
  });

  it("finds an office unit head by their unit, then by the general unit head rule", () => {
    const ids = identitiesOf([], ["COLLEGE_STAFF"], ["Library"]);
    expect(pickPostRule(ids, { "unit:Library": "seat:provc", unitHead: "seat:vp" })).toBe("seat:provc");
    expect(pickPostRule(ids, { unitHead: "seat:vp" })).toBe("seat:vp");
  });

  it("falls back to the Principal for a vacant post, and to the role routing for your own post", async () => {
    expect(await resolvePostTarget(db, "c", "u-hod", ["HOD"], { "role:HOD": "seat:empty" })).toEqual({ kind: "VACANT" });
    expect(await resolvePostTarget(db, "c", "u-pro", ["PRINCIPAL"], { "seat:principal": "seat:provc" })).toBeNull();
  });

  it("lets only the holder of the post decide, not the Vice Chancellor", async () => {
    const req = { approverPost: { seatId: "provc", title: "Pro Vice Chancellor" } };
    expect(await lockedToAnotherPost(db, "c", req, "u-vc")).toContain("Pro Vice Chancellor");
    expect(await lockedToAnotherPost(db, "c", req, "u-pro")).toBeNull();
    expect(await lockedToAnotherPost(db, "c", {}, "u-vc")).toBeNull();
  });

  it("refuses rules for plain staff, self approval and unknown shapes", () => {
    expect(sanitizeLeavePostRouting(RULES).ok).toBe(true);
    for (const bad of [{ "role:PANEL_MEMBER": "AUTO" }, { "seat:vp": "seat:vp" }, { "role:HOD": "PRINCIPAL" }, { x: "AUTO" }, []]) {
      expect(sanitizeLeavePostRouting(bad).ok).toBe(false);
    }
  });

  it("sends faculty leave to the HOD first, then to the approver", async () => {
    expect(await resolvePostTarget(db, "c", "u-faculty", ["PANEL_MEMBER"], { "role:PANEL_MEMBER": "HOD>seat:principal" })).toEqual({
      kind: "FORWARD", by: "HOD", approverUid: "u-pro",
      to: { stage: "PRINCIPAL", title: "Principal", approverPost: { seatId: "principal", title: "Principal" } },
    });
  });

  it("does not apply the faculty rule to an HOD or a Principal", async () => {
    const rules = { "role:PANEL_MEMBER": "HOD>seat:provc" };
    expect(await resolvePostTarget(db, "c", "u-hod", ["HOD", "PANEL_MEMBER"], rules)).toBeNull();
    expect(await resolvePostTarget(db, "c", "u-none", ["PRINCIPAL", "PANEL_MEMBER"], rules)).toBeNull();
  });

  it("lets a post forward, and skips it when vacant, the requester, or the approver too", async () => {
    const go = (rule: string, uid = "u-hod") => resolvePostTarget(db, "c", uid, ["HOD"], { "role:HOD": rule });
    expect(await go("seat:vp>seat:provc")).toMatchObject({ kind: "FORWARD", by: { stage: "VICE_PRINCIPAL", approverPost: { seatId: "vp" } }, to: { title: "Pro Vice Chancellor" } });
    expect(await go("seat:empty>seat:provc")).toMatchObject({ kind: "POST", approverPost: { seatId: "provc" } });
    expect(await go("seat:principal>seat:provc")).toMatchObject({ kind: "POST", approverPost: { seatId: "provc" } });
    expect(await go("seat:vp>seat:empty")).toMatchObject({ kind: "FORWARD", to: { stage: "PRINCIPAL", title: "Principal" } });
  });

  it("refuses two-step rules that cannot work", () => {
    expect(sanitizeLeavePostRouting({ "role:PANEL_MEMBER": "HOD>seat:principal", "role:HOD": "seat:vp>seat:provc" }).ok).toBe(true);
    for (const bad of [{ "role:HOD": "HOD>seat:vp" }, { "seat:vp": "HOD>seat:provc" }, { "seat:vp": "seat:vp>seat:provc" }, { "role:HOD": "seat:vp>seat:vp" }, { "role:HOD": "seat:vp>AUTO" }]) {
      expect(sanitizeLeavePostRouting(bad).ok).toBe(false);
    }
  });
});
