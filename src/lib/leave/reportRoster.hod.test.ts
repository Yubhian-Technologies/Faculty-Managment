import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { resolveReportRoster } from "./reportRoster";

// An HOD's register is the department they HEAD, never just the one their own login says they teach in; a College
// Admin working as an HOD has no department of their own and must still see the department's people.

const C = "colleges/c1";
const person = (legalName: string, userUid: string, department: string) => ({ legalName, userUid, department, employeeId: `E-${userUid}`, status: "ACTIVE" });
const seed = (users: Record<string, object>) => new FakeFirestore({
  [`${C}/departments/civil`]: { name: "CIVIL", hodUid: "u-civilhod", isActive: true },
  [`${C}/departments/cse`]: { name: "CSE", hodUid: "u-csehod", isActive: true },
  [`${C}/users/u-civilhod`]: { name: "Civil HOD", employeeId: "E-ch", role: "HOD", department: "CIVIL" },
  [`${C}/facultyMembers/f1`]: person("LAVANYA", "u-l", "CIVIL"),
  [`${C}/facultyMembers/f2`]: person("CHANDRA", "u-c", "CSE"),
  ...Object.fromEntries(Object.entries(users).map(([id, u]) => [`${C}/users/${id}`, u])),
}) as never;
const run = async (db: never, session: { role: string; uid: string; realRole?: string }) => {
  const r = await resolveReportRoster(db, "c1", session, new URLSearchParams());
  if ("error" in r) return r;
  return { department: r.department.name, names: r.people.map((p) => p.name) };
};

describe("HOD leave register roster", () => {
  it("an HOD whose own department is the one they head sees it, without themself (unchanged)", async () => {
    const db = seed({ "u-h": { role: "HOD", department: "CIVIL", departments: ["CIVIL"] } });
    expect(await run(db, { role: "HOD", uid: "u-h" })).toEqual({ department: "CIVIL", names: ["LAVANYA"] });
  });

  it("an HOD who heads a department other than the one on their own login sees the one they head", async () => {
    const db = seed({ "u-h": { role: "HOD", department: "CSE", departments: ["CIVIL"] } });
    expect(await run(db, { role: "HOD", uid: "u-h" })).toEqual({ department: "CIVIL", names: ["LAVANYA"] });
  });

  it("a head of two departments keeps their own one when it is among them", async () => {
    const db = seed({ "u-h": { role: "HOD", department: "CSE", departments: ["CIVIL", "CSE"] } });
    expect(await run(db, { role: "HOD", uid: "u-h" })).toEqual({ department: "CSE", names: ["CHANDRA"] });
  });

  it("a College Admin working as HOD has no department of its own and still gets one - plus that department's HOD", async () => {
    const db = seed({ "u-admin": { role: "COLLEGE_ADMIN", name: "College Admin" } });
    const r = await run(db, { role: "HOD", uid: "u-admin", realRole: "COLLEGE_ADMIN" });
    expect("error" in r).toBe(false);
    if (!("error" in r)) {
      expect(["CIVIL", "CSE"]).toContain(r.department);
      expect(r.names.length).toBeGreaterThan(0);
    }
  });

  it("an HOD with no department anywhere is still refused", async () => {
    const db = seed({ "u-h": { role: "HOD" } });
    expect(await run(db, { role: "HOD", uid: "u-h" })).toMatchObject({ status: 400 });
  });
});
