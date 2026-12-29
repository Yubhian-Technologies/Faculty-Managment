import { describe, expect, it } from "vitest";
import { officeGroupSet } from "@/lib/faculty/officeOnly";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

const db = (on: boolean) => new FakeFirestore({
  "colleges/c1/settings/facultyGroups": { enabled: on },
  "colleges/c1/facultyMembers/dept": { userUid: "u-dept", employeeCategory: "REGULAR" },
  "colleges/c1/facultyMembers/contract": { userUid: "u-contract", employeeCategory: "CONTRACT" },
  "colleges/c1/facultyMembers/gad": { userUid: "u-gad", employeeCategory: "GAD" },
  "colleges/c1/facultyMembers/office": { userUid: "u-office", officeOnly: { reason: "Deputation" } },
  "colleges/c1/facultyMembers/hod": { userUid: "u-hod", employeeCategory: "PROFESSOR_OF_PRACTICE" },
  "colleges/c1/facultyMembers/seat": { userUid: "u-seat", employeeCategory: "CONTRACT" },
  "colleges/c1/users/u-contract": { role: "PANEL_MEMBER" },
  "colleges/c1/users/u-hod": { role: "HOD" },
  "colleges/c1/users/u-seat": { role: "PANEL_MEMBER", seatRoles: ["HOD"] },
}) as never;

describe("faculty only the College Office manages", () => {
  it("is College and Admin faculty who hold no post", async () => {
    const set = await officeGroupSet(db(true), "c1");
    expect([...set.facultyIds].sort()).toEqual(["contract", "gad", "office"]);
    expect([...set.uids].sort()).toEqual(["u-contract", "u-gad", "u-office"]);
  });

  it("is nobody while the college's switch is off", async () => {
    expect((await officeGroupSet(db(false), "c1")).facultyIds.size).toBe(0);
  });
});
