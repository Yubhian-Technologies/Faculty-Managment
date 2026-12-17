import { beforeAll, describe, expect, it } from "vitest";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import type { Firestore } from "firebase-admin/firestore";
import { createDirectory } from "@/lib/gatePasses/directory";
import { hodOwnsYear, hodSeesYear, ownerDepartmentFor } from "./hodYear";
import { listAll as listEventRequests, inboxKeys as eventInboxKeys } from "@/lib/eventRequests/service";
import { listInbox as certificateInbox } from "@/lib/certifications/service";
import { describeEditor } from "@/lib/studentPermissions/configService";
import { canHodManageFacultyDepartment, getHodDepartmentScope } from "./scope";

// A Basic Science sub-department manages a branch for the 1st year only. Skipped unless FIRESTORE_EMULATOR_HOST is set.

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST;
const C = `hodyearrule-${Date.now().toString(36)}`;
let db: Firestore;
const col = (name: string) => db.collection("colleges").doc(C).collection(name);
const owns = async (uid: string, year: number) =>
  hodOwnsYear(db, C, await getHodDepartmentScope(db, C, uid, { activeOnly: false }), { department: "AIML", year, courseId: "btech" });

describe.skipIf(!RUN)("hodOwnsYear (emulator)", () => {
  beforeAll(async () => {
    const app = getApps().find((a) => a.name === "hod-year") ?? initializeApp({ projectId: "demo-fms" }, "hod-year");
    db = getFirestore(app);
    await col("departments").doc("aiml").set({ name: "AIML", hodUid: "aiml" });
    await col("departments").doc("bs").set({ name: "BS", hodUid: "bs", hasSubDepartments: true });
    await col("departments").doc("maths").set({ name: "BS-Maths", hodUid: "maths", parentDepartmentId: "bs", assignedYears: [1], managedDepartments: ["AIML"] });
    await col("departments").doc("cse").set({ name: "CSE", hodUid: "cse" });
    for (const [uid, dept] of [["aiml", "AIML"], ["bs", "BS"], ["maths", "BS-Maths"], ["cse", "CSE"]]) {
      await col("users").doc(uid).set({ role: "HOD", isActive: true, name: uid, department: dept, departments: [dept] });
    }
  }, 30000);

  it.each([
    ["maths", 1, true], ["bs", 1, true], ["aiml", 1, false], ["cse", 1, false],
    ["maths", 3, false], ["bs", 3, false], ["aiml", 3, true], ["cse", 3, false],
  ])("%s on AIML year %i -> %s", async (uid, year, expected) => {
    expect(await owns(uid, year)).toBe(expected);
  });

  it("a record with no year is judged by department alone", async () => {
    const scope = await getHodDepartmentScope(db, C, "maths", { activeOnly: false });
    expect(await hodOwnsYear(db, C, scope, { department: "AIML" })).toBe(true);
    expect(await hodOwnsYear(db, C, scope, { department: "CSE" })).toBe(false);
  });

  it("notifications and gate passes go to the year's owner", async () => {
    expect(await ownerDepartmentFor(db, C, "AIML", 1)).toBe("BS-Maths");
    expect(await ownerDepartmentFor(db, C, "AIML", 3)).toBe("AIML");
    const dir = createDirectory(db);
    expect(await dir.hodUidsOf(C, "AIML", 1)).toEqual(["maths"]);
    expect(await dir.hodUidsOf(C, "AIML", 3)).toEqual(["aiml"]);
    expect(await dir.heads(C, "maths", "AIML", 3)).toBe(false);
  });

  it.each([
    ["maths", 1, true], ["maths", 3, false], ["bs", 1, true], ["bs", 3, false],
    ["aiml", 1, true], ["aiml", 3, true], ["cse", 1, false], ["cse", 3, false],
  ])("%s may look at AIML year %i -> %s", async (uid, year, expected) => {
    const scope = await getHodDepartmentScope(db, C, uid, { activeOnly: false });
    expect(await hodSeesYear(db, C, scope, { department: "AIML", year, courseId: "btech" })).toBe(expected);
  });

  const hod = (uid: string) => ({ uid, name: uid, collegeId: C, roles: ["HOD"] }) as unknown as Parameters<typeof describeEditor>[1];

  it("event requests are for the faculty member's own HOD", async () => {
    expect(await eventInboxKeys(db, hod("aiml"))).toContain("HOD|AIML");
    expect(await eventInboxKeys(db, hod("maths"))).not.toContain("HOD|AIML");
    expect(await eventInboxKeys(db, hod("bs"))).not.toContain("HOD|AIML");
    expect(await listEventRequests(db, hod("maths"))).toEqual([]);
  });

  it("a managing HOD cannot edit the branch's permission settings", async () => {
    expect((await describeEditor(db, hod("aiml"))).departments).toEqual(["AIML"]);
    expect((await describeEditor(db, hod("maths"))).departments).toEqual(["BS-Maths"]);
    expect((await describeEditor(db, hod("bs"))).departments).not.toContain("AIML");
  });

  it("a certificate saved with the wrong year's HOD shows only to the right one", async () => {
    await col("students").doc("s3").set({ year: 3, department: "AIML" });
    await col("certificateRequests").doc("r3").set({
      status: "IN_PROGRESS", requesterUid: "stu", studentId: "s3", studentDepartment: "AIML", studentYear: 3, createdAt: new Date(),
      pendingRecipientUids: ["aiml", "maths"], currentStepIndex: 0,
      flow: [{ type: "SEQUENTIAL", label: "HOD", recipient: { kind: "STUDENT_DEPARTMENT_HOD" } }],
      steps: [{ type: "SEQUENTIAL", status: "PENDING" }],
    });
    const inbox = async (uid: string) => (await certificateInbox(db, { uid, name: uid, collegeId: C } as Parameters<typeof certificateInbox>[1])).map((r) => r.id);
    expect(await inbox("aiml")).toEqual(["r3"]);
    expect(await inbox("maths")).toEqual([]);
  });

  it("a managed branch's faculty is never the managing HOD's", async () => {
    for (const uid of ["maths", "bs"]) {
      expect(canHodManageFacultyDepartment(await getHodDepartmentScope(db, C, uid, { activeOnly: false }), "AIML")).toBe(false);
    }
  });
});
