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

  it("sends faculty and staff to a post, without ever reaching anyone more senior", async () => {
    const rules = { "role:PANEL_MEMBER": "seat:provc", "role:COLLEGE_STAFF": "seat:vc" };
    expect(await resolvePostTarget(db, "c", "u-faculty", ["PANEL_MEMBER"], rules)).toMatchObject({ kind: "POST", approverPost: { seatId: "provc" } });
    expect(await resolvePostTarget(db, "c", "u-staff", ["COLLEGE_STAFF"], rules)).toMatchObject({ kind: "POST", approverPost: { seatId: "vc" } });
    expect(await resolvePostTarget(db, "c", "u-hod", ["PANEL_MEMBER", "HOD"], rules)).toBeNull();
    expect(pickPostRule(identitiesOf([], ["COLLEGE_STAFF"], ["Library"]), rules)).toBeNull();
  });

  it("sends the Principal's leave to a post, but never a leadership post holder's", async () => {
    const rules = { "role:PRINCIPAL": "seat:vc" };
    expect(await resolvePostTarget(db, "c", "u-principal", ["PRINCIPAL"], rules)).toMatchObject({ kind: "POST", approverPost: { seatId: "vc" } });
    expect(await resolvePostTarget(db, "c", "u-vc", ["PRINCIPAL"], rules)).toBeNull();
    // Vacant post: the role routing (Management), never back to the Principal.
    expect(await resolvePostTarget(db, "c", "u-principal", ["PRINCIPAL"], { "role:PRINCIPAL": "seat:empty" })).toBeNull();
  });

  it("refuses rules for seat-only roles, self approval and unknown shapes", () => {
    expect(sanitizeLeavePostRouting(RULES).ok).toBe(true);
    expect(sanitizeLeavePostRouting({ "role:PANEL_MEMBER": "seat:vc", "role:PRINCIPAL": "seat:vc" }).ok).toBe(true);
    for (const bad of [{ "role:DEPARTMENT_OFFICE": "AUTO" }, { "seat:vp": "seat:vp" }, { "role:HOD": "PRINCIPAL" }, { x: "AUTO" }, []]) {
      expect(sanitizeLeavePostRouting(bad).ok).toBe(false);
    }
  });
});
