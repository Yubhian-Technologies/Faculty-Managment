import { describe, expect, it } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import { planCollege } from "../../../scripts/lib/nameCasePlan.mjs";

// The migration's plan on a small copy of a college: what it changes, what it must never touch, and that a second run is empty.
const C = "c1";
function seed() {
  const fake = new FakeFirestore();
  fake.seed(`colleges/${C}/facultyMembers/f1`, { legalName: "Jonnalagadda Venkatesh", honorific: "Mr", userUid: "u1", employeeId: "E1", mobileNo: "9000000001", department: "CSE" });
  fake.seed(`colleges/${C}/facultyMembers/f2`, { legalName: "Dr. Meenakshi Iyer", userUid: "u2", employeeId: "E2" });
  fake.seed(`colleges/${C}/facultyMembers/f3`, { legalName: "RAVI KUMAR", honorific: "DR.", userUid: "u3", employeeId: "E3" });
  fake.seed(`colleges/${C}/users/u1`, { name: "Mr.Jonnalagadda Venkatesh", email: "a@x.test", role: "PANEL_MEMBER" });
  fake.seed(`colleges/${C}/users/u2`, { name: "Dr. Meenakshi Iyer", email: "b@x.test", role: "PANEL_MEMBER" });
  fake.seed(`colleges/${C}/users/u3`, { name: "DR.RAVI KUMAR", email: "c@x.test", role: "PANEL_MEMBER" });
  fake.seed(`colleges/${C}/students/s1`, { name: "Balla Akshaya", rollNumber: "R1", uid: "u4", mobileNo: "9000000002" });
  fake.seed(`colleges/${C}/students/s2`, { name: "SRI PARASARA PATTI", rollNumber: "R2" });
  fake.seed(`colleges/${C}/users/u4`, { name: "Balla Akshaya", role: "STUDENT", email: "r1@students.internal" });
  fake.seed(`systemUsers/u4`, { name: "Balla Akshaya", collegeId: C });
  fake.seed(`studentUsernames/R1`, { collegeId: C, studentDocId: "s1", name: "Balla Akshaya", uid: "u4" });
  fake.seed(`colleges/${C}/supportingStaff/t1`, { legalName: "Mr. T. SUNIL KUMAR", employeeId: "S1" });
  fake.seed(`colleges/${C}/candidates/k1`, { name: "Dr.Tata Sivaiah", email: "t@x.test" });
  fake.seed(`colleges/${C}/honorifics/h1`, { name: "Dr", isActive: true });
  return fake;
}

describe("name-case migration plan", () => {
  it("plans only name fields, in the standard form", async () => {
    const { changes } = await planCollege(asFirestore(seed()), C);
    const at = (path: string, field: string) => changes.find((c: { path: string; field: string }) => c.path === path && c.field === field)?.after;
    expect(at(`colleges/${C}/facultyMembers/f1`, "legalName")).toBe("JONNALAGADDA VENKATESH");
    expect(at(`colleges/${C}/facultyMembers/f1`, "honorific")).toBe("MR.");
    expect(at(`colleges/${C}/facultyMembers/f2`, "legalName")).toBe("MEENAKSHI IYER");
    expect(at(`colleges/${C}/facultyMembers/f2`, "honorific")).toBe("DR.");
    expect(at(`colleges/${C}/users/u1`, "name")).toBe("MR.JONNALAGADDA VENKATESH");
    expect(at(`colleges/${C}/users/u2`, "name")).toBe("DR.MEENAKSHI IYER");
    expect(at(`colleges/${C}/students/s1`, "name")).toBe("BALLA AKSHAYA");
    expect(at(`colleges/${C}/users/u4`, "name")).toBe("BALLA AKSHAYA");
    expect(at(`systemUsers/u4`, "name")).toBe("BALLA AKSHAYA");
    expect(at(`studentUsernames/R1`, "name")).toBe("BALLA AKSHAYA");
    expect(at(`colleges/${C}/supportingStaff/t1`, "legalName")).toBe("MR.T. SUNIL KUMAR");
    expect(at(`colleges/${C}/candidates/k1`, "name")).toBe("DR.TATA SIVAIAH");
    expect(at(`colleges/${C}/honorifics/h1`, "name")).toBe("DR.");
    // Never touched: only name / title fields appear in the plan.
    expect(new Set(changes.map((c: { field: string }) => c.field))).toEqual(new Set(["legalName", "honorific", "name"]));
  });

  it("leaves records that are already standard alone (a given name SRI is not a title)", async () => {
    const { changes } = await planCollege(asFirestore(seed()), C);
    const paths = changes.map((c: { path: string }) => c.path);
    expect(paths).not.toContain(`colleges/${C}/facultyMembers/f3`);
    expect(paths).not.toContain(`colleges/${C}/users/u3`);
    expect(paths).not.toContain(`colleges/${C}/students/s2`);
  });

  it("is idempotent: applying the plan and planning again finds nothing", async () => {
    const fake = seed();
    const { changes } = await planCollege(asFirestore(fake), C);
    const byPath = new Map<string, Record<string, unknown>>();
    for (const c of changes as { path: string; field: string; after: unknown }[]) byPath.set(c.path, { ...(byPath.get(c.path) ?? {}), [c.field]: c.after });
    for (const [path, fields] of byPath) await asFirestore(fake).doc(path).update(fields);
    expect((await planCollege(asFirestore(fake), C)).changes).toEqual([]);
  });
});
