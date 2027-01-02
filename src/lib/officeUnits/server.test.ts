import { describe, expect, it, vi } from "vitest";
import type { Firestore } from "firebase-admin/firestore";

const roleHolders = vi.hoisted(() => ({ list: [] as { id: string; name: string }[] }));
vi.mock("@/lib/roles/findUsersByRoles", () => ({ findUsersByRoles: async () => roleHolders.list.map((h) => ({ id: h.id, get: () => h.name })) }));
vi.mock("@/lib/firestore/sharedReads", () => ({ cachedValue: (_k: string, _t: number, load: () => Promise<unknown>) => load() }));

import { headedStaff } from "./attendance";
import { decidingOfficeUnits, officeAttendanceRoute, officeUnitTimings, resolveOfficeRoute } from "./server";
import { cleanUnitConfigPatch, shiftOfPerson, type OfficeUnitConfig } from "./config";

function db(configs: Record<string, OfficeUnitConfig>, users: Record<string, Record<string, unknown>>) {
  const college = {
    collection: (name: string) => ({
      doc: (id: string) => ({ get: async () => ({ data: () => (name === "users" ? users[id] : { units: configs }) }) }),
    }),
  };
  return { collection: () => ({ doc: () => college }) } as unknown as Firestore;
}

const staff = { role: "COLLEGE_STAFF", department: "Library" };
const users = {
  asha: { ...staff, name: "Asha" },
  lib: { ...staff, name: "Librarian", seatRoles: ["LIBRARY"] },
  office: { role: "COLLEGE_OFFICE", name: "Office" },
};

describe("resolveOfficeRoute", () => {
  it("goes to the unit head by default, and to the usual routing when the unit says Principal", async () => {
    roleHolders.list = [{ id: "lib", name: "Librarian" }];
    expect(await resolveOfficeRoute(db({}, users), "c", "asha")).toMatchObject({ office: "UNIT_HEAD", headUid: "lib" });
    expect(await resolveOfficeRoute(db({ Library: { approver: "PRINCIPAL" } }, users), "c", "asha")).toBeNull();
  });

  it("sends a staff member's request to the chosen head, else the role holder", async () => {
    roleHolders.list = [{ id: "lib", name: "Librarian" }];
    expect(await resolveOfficeRoute(db({ Library: { approver: "UNIT_HEAD" } }, users), "c", "asha"))
      .toMatchObject({ office: "UNIT_HEAD", headUid: "lib", approverUnitId: "office:Library" });
  });

  it("never sends the head's own request to themselves, nor anywhere without a head", async () => {
    roleHolders.list = [{ id: "lib", name: "Librarian" }];
    expect(await resolveOfficeRoute(db({ Library: { approver: "UNIT_HEAD" } }, users), "c", "lib")).toBeNull();
    roleHolders.list = [];
    expect(await resolveOfficeRoute(db({ Library: { approver: "UNIT_HEAD" } }, users), "c", "asha")).toBeNull();
  });

  it("sends it to the College Office when the unit says so", async () => {
    expect(await resolveOfficeRoute(db({ Library: { approver: "COLLEGE_OFFICE" } }, users), "c", "asha"))
      .toMatchObject({ office: "COLLEGE_OFFICE", headName: "College Office" });
  });
});

describe("a chosen approver", () => {
  const d = () => db({ Library: { approver: "PERSON", approverUid: "asha", headUid: "lib" } }, { ...users, ravi: { ...staff, name: "Ravi" } });

  it("decides the staff's requests, with the Unit Head", async () => {
    expect(await resolveOfficeRoute(d(), "c", "ravi")).toMatchObject({ office: "PERSON", headUid: "asha", headName: "Asha" });
    expect((await decidingOfficeUnits(d(), "c", "asha")).all).toEqual(["Library"]);
    expect((await decidingOfficeUnits(d(), "c", "lib")).all).toEqual(["Library"]);
  });

  it("leaves their own request to the head, and the head's to the college's routing", async () => {
    expect(await resolveOfficeRoute(d(), "c", "asha")).toMatchObject({ office: "UNIT_HEAD", headUid: "lib" });
    expect(await resolveOfficeRoute(d(), "c", "lib")).toBeNull();
  });
});

describe("decidingOfficeUnits", () => {
  it("lets only the person the settings name decide", async () => {
    const byHead = db({ Library: { approver: "UNIT_HEAD" } }, users);
    expect((await decidingOfficeUnits(byHead, "c", "lib")).all).toEqual(["Library"]);
    expect((await decidingOfficeUnits(byHead, "c", "asha")).all).toEqual([]);
    expect((await decidingOfficeUnits(byHead, "c", "office")).all).toEqual([]);
    const byOffice = db({ Library: { approver: "COLLEGE_OFFICE" } }, users);
    expect((await decidingOfficeUnits(byOffice, "c", "office")).all).toEqual(["Library"]);
    expect(await decidingOfficeUnits(byOffice, "c", "lib")).toEqual({ all: [], headed: ["Library"] });
  });
});

describe("library access", () => {
  it("keeps only real library modules", () => {
    expect(cleanUnitConfigPatch({ access: { asha: ["loans", "budget"], lib: "books" } })).toEqual({ access: { asha: ["loans"], lib: [] } });
  });
});

describe("shifts", () => {
  const morning = { id: "m", name: "Morning", startTime: "08:00", endTime: "14:00", graceMinutes: 10 };

  it("apply to the staff put on them only", async () => {
    const d = db({ Library: { shifts: [morning], shiftOf: { asha: "m" } } }, users);
    expect(await officeUnitTimings(d, "c", "asha")).toEqual({ startTime: "08:00", endTime: "14:00", graceMinutes: 10 });
    expect(await officeUnitTimings(d, "c", "lib")).toBeNull();
  });

  it("can differ by day of the week", () => {
    const evening = { ...morning, id: "e", name: "Evening" };
    const cfg: OfficeUnitConfig = { shifts: [morning, evening], shiftOf: { asha: "m" }, weekShiftOf: { asha: { "1": "e", "6": "college" } } };
    // 04/01/2027 is a Monday, 05/01 a Tuesday, 09/01 a Saturday.
    expect(["2027-01-04", "2027-01-05", "2027-01-09"].map((day) => shiftOfPerson(cfg, "asha", day)?.id ?? null)).toEqual(["e", "m", null]);
    expect(cleanUnitConfigPatch({ weekShiftOf: { asha: { "1": "e", "9": "m", "2": "" } } })).toEqual({ weekShiftOf: { asha: { "1": "e" } } });
  });

  it("are checked before saving", () => {
    expect(() => cleanUnitConfigPatch({ shifts: [{ ...morning, endTime: "" }] })).toThrow();
    expect(() => cleanUnitConfigPatch({ shifts: [{ ...morning, endTime: "07:00" }] })).toThrow();
    expect(() => cleanUnitConfigPatch({ shifts: [morning, { ...morning, id: "n" }] })).toThrow();
    expect(() => cleanUnitConfigPatch({ approver: "HOD" })).toThrow();
    expect(cleanUnitConfigPatch({ shifts: [morning], headUid: "", shiftOf: { asha: "m", lib: "" } })).toEqual({ shifts: [morning], headUid: null, shiftOf: { asha: "m" } });
  });
});

describe("officeAttendanceRoute (missed check-ins)", () => {
  it("goes to the unit's head, whoever the unit sends its leave to", async () => {
    roleHolders.list = [];
    const d = db({ Library: { approver: "PRINCIPAL", headUid: "lib" } }, users);
    expect((await officeAttendanceRoute(d, "c", "asha")).route).toMatchObject({ office: "UNIT_HEAD", headUid: "lib" });
  });

  it("goes to the Principal when nobody in a built-in unit can decide", async () => {
    roleHolders.list = [];
    expect(await officeAttendanceRoute(db({}, users), "c", "asha")).toEqual({ route: null, principal: true });
    expect(await officeAttendanceRoute(db({ Library: { headUid: "asha" } }, users), "c", "asha")).toEqual({ route: null, principal: true });
  });

  it("leaves a college-defined unit without a head with the College Office", async () => {
    const d = db({}, { ...users, iq: { role: "COLLEGE_STAFF", department: "IQAC", name: "Iq" } });
    expect(await officeAttendanceRoute(d, "c", "iq")).toEqual({ route: null });
  });
});

describe("the head's attendance tools", () => {
  it("refuse anyone who heads no unit", async () => {
    roleHolders.list = [];
    await expect(headedStaff(db({ Library: { headUid: "lib" } }, users), { uid: "asha", collegeId: "c", name: "Asha" })).rejects.toMatchObject({ status: 403 });
  });
});
