import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { attendanceSettingsFor, personEndTime, personForenoonLateAfter, personLateAfter } from "@/lib/functionalUnits/attendanceSettings";

// Check-in and check-out of a unit staff member follow their own shift.
const shift = (id: string, startTime: string, endTime: string) => ({ id, name: id, startTime, endTime, graceMinutes: 5 });
const db = () => {
  const fake = new FakeFirestore({});
  const staff = { role: "COLLEGE_STAFF", department: "Library" };
  fake.docs.set("colleges/shiftc/users/early", staff);
  fake.docs.set("colleges/shiftc/users/late", staff);
  fake.docs.set("colleges/shiftc/settings/officeUnitConfig", {
    units: { Library: { shifts: [shift("s1", "07:30", "15:30"), shift("s3", "14:30", "22:30")], shiftOf: { early: "s1", late: "s3" } } },
  });
  return fake as unknown as Parameters<typeof personLateAfter>[0];
};

describe("unit shift timings", () => {
  it("sets the late cut-off and closing time from the person's shift", async () => {
    const d = db();
    expect([await personLateAfter(d, "shiftc", "early"), await personEndTime(d, "shiftc", "early")]).toEqual(["07:35", "15:30"]);
    expect([await personLateAfter(d, "shiftc", "late"), await personEndTime(d, "shiftc", "late")]).toEqual(["14:35", "22:30"]);
    const place = await attendanceSettingsFor(d, "shiftc", "late");
    expect([place.lateAfter, place.endTime]).toEqual(["14:35", "22:30"]);
  });

  it("on a forenoon leave, never expects a later shift before it starts", async () => {
    const d = db();
    expect(await personForenoonLateAfter(d, "shiftc", "early")).toBe("13:05");
    expect(await personForenoonLateAfter(d, "shiftc", "late")).toBe("14:35");
    expect(await (await attendanceSettingsFor(d, "shiftc", "late")).forenoonLateAfter()).toBe("14:35");
  });
});
