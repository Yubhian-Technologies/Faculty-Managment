import { beforeAll, describe, expect, it } from "vitest";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { svcWithUploader as svc } from "./proofUploader.testutil";
import type { ActingUser } from "./service";
import { istDateKey } from "@/lib/attendance/istTime";
import { shiftDate } from "./rules";

// "Either / or" steps and faculty-raised requests asking the mentor / class incharge, on the Firestore EMULATOR.

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST;
const C = `either-${Date.now().toString(36)}`;
let D = shiftDate(istDateKey(), 1);
while (new Date(`${D}T00:00:00Z`).getUTCDay() !== 2) D = shiftDate(D, 1);
let db: Firestore;
const col = (name: string) => db.collection("colleges").doc(C).collection(name);
const user = (uid: string, roles: string[]): ActingUser => ({ uid, name: uid, collegeId: C, roles });

async function seed() {
  await db.collection("colleges").doc(C).set({ name: "Test College" });
  await col("departments").doc("cse").set({ name: "CSE", hodUid: "hod1" });
  await col("users").doc("hod1").set({ role: "HOD", department: "CSE", departments: ["CSE"], isActive: true, name: "hod1" });
  for (const uid of ["fac1", "ci1", "m1", "m2"]) await col("users").doc(uid).set({ role: "PANEL_MEMBER", department: "CSE", isActive: true, name: uid });
  await col("sections").doc("a").set({ department: "CSE", name: "A", year: 3, courseId: "btech", facultyInchargeUid: "ci1" });
  for (const [id, mentorUid] of [["s1", "m1"], ["s2", "m2"], ["s3", "m1"]]) {
    await col("students").doc(id).set({ department: "CSE", section: "A", year: 3, courseId: "btech", rollNumber: id, name: id, status: "REGULAR", mentorUid });
  }
}

describe.skipIf(!RUN)("either / or approval steps (emulator)", () => {
  beforeAll(async () => {
    const app = getApps().find((a) => a.name === "either-int") ?? initializeApp({ projectId: "demo-fms" }, "either-int");
    db = getFirestore(app);
    await seed();
    const cfg = await svc.readConfig(db, user("pri1", ["PRINCIPAL"]));
    await svc.writeConfig(db, user("pri1", ["PRINCIPAL"]), { ...cfg, college: { routes: { FACULTY: { "*": ["CLASS_INCHARGE+MENTOR", "HOD"] } } } });
  }, 30000);

  it("splits a faculty group by incharge and mentor, and either one decides their own part", async () => {
    const rs = await svc.createFacultyRequests(db, user("fac1", ["PANEL_MEMBER"]), {
      categoryId: "external-participation.hackathons", eventLocation: "EXTERNAL", title: "Hackathon", description: "Finals",
      fromDate: D, toDate: D, periods: "ALL", studentIds: ["s1", "s2", "s3"],
      proof: [{ url: `https://firebasestorage.googleapis.com/v0/b/b/o/${encodeURIComponent(`student-permission-proofs/${C}/u/a.pdf`)}?alt=media`, name: "Invite" }],
    });
    expect(rs.map((r) => r.payload.students.map((s) => s.id).sort().join()).sort()).toEqual(["s1,s3", "s2"]);
    const ofM1 = rs.find((r) => r.payload.mentorUid === "m1")!;
    const ofM2 = rs.find((r) => r.payload.mentorUid === "m2")!;
    expect(ofM1).toMatchObject({ pendingKey: "CLASS_INCHARGE|ci1", altPendingKeys: ["MENTOR|m1"] });

    const inbox = async (uid: string) => (await svc.listInbox(db, user(uid, ["PANEL_MEMBER"]))).map((r) => r.id).sort();
    expect(await inbox("ci1")).toEqual([ofM1.id, ofM2.id].sort());
    expect(await inbox("m1")).toEqual([ofM1.id]);
    await expect(svc.decide(db, user("m2", ["PANEL_MEMBER"]), ofM1.id, "APPROVE")).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(await svc.decide(db, user("m1", ["PANEL_MEMBER"]), ofM1.id, "APPROVE")).toMatchObject({ status: "APPROVED", pendingKey: null });
    expect((await col("approvalRequests").doc(ofM1.id).get()).data()).not.toHaveProperty("altPendingKeys");
    expect(await inbox("ci1")).toEqual([ofM2.id]);
  });
});
