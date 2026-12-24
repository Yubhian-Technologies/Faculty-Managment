import { beforeAll, describe, expect, it } from "vitest";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import type { Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { shiftDate } from "./rules";
import { svcWithUploader as svc } from "./proofUploader.testutil";
import type { ActingUser } from "./service";

// A branch's 1st year is run by a Basic Science sub-department; its later years by the branch's own HOD. A permission
// request must reach, and be decidable by, only the HOD who owns that year. Skipped unless FIRESTORE_EMULATOR_HOST is set.

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST;
const C = `hodyear-${Date.now().toString(36)}`;
let db: Firestore;
const col = (name: string) => db.collection("colleges").doc(C).collection(name);
const user = (uid: string, roles: string[]): ActingUser => ({ uid, name: uid, collegeId: C, roles });
const aiml = user("aiml", ["HOD"]);
const maths = user("maths", ["HOD"]);
const bs = user("bs", ["HOD"]);
const faculty = user("fac", ["PANEL_MEMBER"]);

let cursor = shiftDate(istDateKey(), 14);
const input = (extra: object = {}) => {
  do { cursor = shiftDate(cursor, 1); } while (new Date(`${cursor}T00:00:00Z`).getUTCDay() === 0);
  const url = `https://firebasestorage.googleapis.com/v0/b/b/o/${encodeURIComponent(`student-permission-proofs/${C}/u/a.pdf`)}?alt=media`;
  return { categoryId: "external-participation.hackathons", eventLocation: "EXTERNAL", title: "Hackathon", description: "Finals", fromDate: cursor, toDate: cursor, periods: "ALL", proof: [{ url, name: "Invite" }], ...extra };
};
const ids = (rs: { id: string }[]) => rs.map((r) => r.id);
const notified = async (uid: string) => (await col("notifications").where("toUid", "==", uid).get()).size;

describe.skipIf(!RUN)("permission approver follows the student's year (emulator)", () => {
  beforeAll(async () => {
    const app = getApps().find((a) => a.name === "perm-year") ?? initializeApp({ projectId: "demo-fms" }, "perm-year");
    db = getFirestore(app);
    await db.collection("colleges").doc(C).set({ name: "Year College" });
    await col("departments").doc("aiml").set({ name: "AIML", hodUid: "aiml" });
    await col("departments").doc("bs").set({ name: "BS", hodUid: "bs", hasSubDepartments: true });
    await col("departments").doc("maths").set({ name: "BS-Maths", hodUid: "maths", parentDepartmentId: "bs", assignedYears: [1], managedDepartments: ["AIML"] });
    for (const [uid, dept] of [["aiml", "AIML"], ["bs", "BS"], ["maths", "BS-Maths"]]) {
      await col("users").doc(uid).set({ role: "HOD", isActive: true, name: uid, department: dept, departments: [dept] });
    }
    for (const year of [1, 3]) {
      await col("sections").doc(`sec${year}`).set({ department: "AIML", name: "A", year, courseId: "btech" });
      await col("students").doc(`s${year}`).set({ department: "AIML", section: "A", year, courseId: "btech", rollNumber: `R${year}`, name: `Year ${year}`, status: "REGULAR", uid: `u${year}` });
    }
  }, 30000);

  it("3rd year: the branch HOD only", async () => {
    const r = await svc.createStudentRequest(db, user("u3", ["STUDENT"]), input());
    expect(ids(await svc.listInbox(db, aiml))).toContain(r.id);
    for (const other of [maths, bs]) {
      expect(ids(await svc.listInbox(db, other))).not.toContain(r.id);
      expect(ids(await svc.listForOversight(db, other))).not.toContain(r.id);
      expect(await svc.canView(db, other, r)).toBe(false);
      await expect(svc.decide(db, other, r.id, "APPROVE")).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(svc.cancelRequest(db, other, r.id, "no")).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect((await svc.decide(db, aiml, r.id, "APPROVE")).status).toBe("APPROVED");
  });

  it("1st year: the managing Basic Science HODs, not the branch HOD; the managing HOD is notified", async () => {
    const [aimlBefore, mathsBefore] = [await notified("aiml"), await notified("maths")];
    const r = await svc.createStudentRequest(db, user("u1", ["STUDENT"]), input());
    expect(await notified("maths")).toBe(mathsBefore + 1);
    expect(await notified("aiml")).toBe(aimlBefore);
    expect(ids(await svc.listInbox(db, maths))).toContain(r.id);
    expect(ids(await svc.listInbox(db, bs))).toContain(r.id);
    expect(ids(await svc.listInbox(db, aiml))).not.toContain(r.id);
    await expect(svc.decide(db, aiml, r.id, "APPROVE")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await svc.decide(db, maths, r.id, "APPROVE")).status).toBe("APPROVED");
  });

  it("a faculty group spanning both years becomes one request per owning HOD", async () => {
    const rs = await svc.createFacultyRequests(db, faculty, input({ studentIds: ["s1", "s3"] }));
    expect(rs.map((r) => r.payload.students.map((s) => s.year))).toEqual(expect.arrayContaining([[1], [3]]));
    expect(rs).toHaveLength(2);
  });
}, 60000);
