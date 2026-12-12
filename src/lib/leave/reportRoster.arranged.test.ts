import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { resolveReportRoster } from "./reportRoster";

// The leave history register lists a department's people; once the HOD / Principal arranged that department
// (Arrange Order on Staff Profiles) the register follows the same order.

const C = "colleges/c1";
const faculty = (legalName: string, userUid: string) => ({ legalName, userUid, department: "CSE", employeeId: `E-${userUid}`, status: "ACTIVE" });
const seed = (order?: string[]) => new FakeFirestore({
  [`${C}/departments/cse`]: { name: "CSE", hodUid: "u-hod" },
  [`${C}/users/u-hod`]: { name: "Dr HOD", employeeId: "E-hod" },
  [`${C}/facultyMembers/f-hod`]: faculty("Dr HOD", "u-hod"),
  [`${C}/facultyMembers/f-a`]: faculty("Amy", "u-a"),
  [`${C}/facultyMembers/f-b`]: faculty("Bob", "u-b"),
  [`${C}/facultyMembers/f-c`]: faculty("Cat", "u-c"),
  ...(order ? { [`${C}/facultyOrders/cse`]: { order } } : {}),
}) as never;
const names = async (db: never) => {
  const r = await resolveReportRoster(db, "c1", { role: "PRINCIPAL", uid: "p1" }, new URLSearchParams("departmentId=cse"));
  if ("error" in r) throw new Error(r.error);
  return r.people.map((p) => p.name);
};

describe("leave history register order", () => {
  it("is unchanged while the department was never arranged", async () => {
    expect(await names(seed())).toEqual(["Dr HOD", "Dr HOD", "Amy", "Bob", "Cat"]);
  });

  it("follows the arranged order, the HOD included (found by login), unnamed people last", async () => {
    // Cat first, then Amy; the HOD is not named, Bob neither
    expect(await names(seed(["f-c", "f-a"]))).toEqual(["Cat", "Amy", "Dr HOD", "Dr HOD", "Bob"]);
    // the HOD named first moves to the top and the arranged order holds from there
    expect((await names(seed(["f-hod", "f-b"]))).slice(0, 3)).toEqual(["Dr HOD", "Dr HOD", "Bob"]);
  });
});
