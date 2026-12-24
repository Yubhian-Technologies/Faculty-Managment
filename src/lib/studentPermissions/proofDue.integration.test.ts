import { beforeAll, describe, expect, it } from "vitest";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import type { Firestore } from "firebase-admin/firestore";
import * as svc from "./service";
import type { ActingUser } from "./service";
import { savePermissionConfig } from "./configStore";
import { shiftDate } from "./rules";
import { sendProofReminders } from "./proofReminders";
import { istDateKey } from "@/lib/attendance/istTime";

// Proof due date + reminders on the Firestore EMULATOR (skipped without FIRESTORE_EMULATOR_HOST).

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST;
const C = `due-${Date.now().toString(36)}`;
const nextTuesday = (from: string) => { let d = shiftDate(from, 1); while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 2) d = shiftDate(d, 1); return d; };
const DAY = nextTuesday(istDateKey());
let db: Firestore;
const col = (name: string) => db.collection("colleges").doc(C).collection(name);
const user = (uid: string, roles: string[]): ActingUser => ({ uid, name: uid, collegeId: C, roles });
const hod = user("hod1", ["HOD"]);
const stu1 = user("stu1", ["STUDENT"]);
const stu2 = user("stu2", ["STUDENT"]);
const stu3 = user("stu3", ["STUDENT"]);
const input = (categoryId: string) => ({ categoryId, eventLocation: "EXTERNAL", title: "Event", description: "Details", fromDate: DAY, toDate: DAY, periods: [2], proof: [] });
const get = async (id: string) => (await col("approvalRequests").doc(id).get()).data() as { payload: { proofOpen?: boolean; afterProof?: { dueDate?: string } } };
const notes = async (uid: string, type: string) => (await col("notifications").where("toUid", "==", uid).where("type", "==", type).get()).size;
const upload = (uid: string) => ({ url: `https://firebasestorage.googleapis.com/v0/b/b/o/${encodeURIComponent(`student-permission-proofs/${C}/${uid}/cert.pdf`)}?alt=media`, name: "Certificate" });

describe.skipIf(!RUN)("student permissions: proof due date and reminders (emulator)", () => {
  const ids: Record<string, string> = {};
  beforeAll(async () => {
    const app = getApps().find((a) => a.name === "due-int") ?? initializeApp({ projectId: "demo-fms" }, "due-int");
    db = getFirestore(app);
    await db.collection("colleges").doc(C).set({ name: "Test College" });
    await col("departments").doc("cse").set({ name: "CSE", hodUid: "hod1" });
    await col("users").doc("hod1").set({ role: "HOD", department: "CSE", departments: ["CSE"], isActive: true, name: "hod1" });
    await col("sections").doc("sec").set({ department: "CSE", name: "A", year: 3, courseId: "btech" });
    for (const [id, uid] of [["s1", "stu1"], ["s2", "stu2"], ["s3", "stu3"]]) {
      await col("students").doc(id).set({ department: "CSE", section: "A", year: 3, courseId: "btech", rollNumber: id, name: id, status: "REGULAR", uid });
    }
    await savePermissionConfig(db, C, {
      enabled: true, departments: {},
      college: { limits: {
        maxDays: 15,
        proofLaterByType: { "external-participation": true, certifications: true, "placement-career": true },
        proofDue: { days: 7, remind: true },
        proofDueByType: { "external-participation": { days: 3, remind: true }, certifications: { days: 2, remind: false }, "placement-career": { days: 0, remind: true } },
      } },
    }, "pri");
  }, 30000);

  it("approval sets the due date from the type's rule: last covered day + its days", async () => {
    ids.sports = (await svc.createStudentRequest(db, stu1, input("external-participation.hackathons"))).id;
    await svc.decide(db, hod, ids.sports, "APPROVE");
    const d = await get(ids.sports);
    expect(d.payload.proofOpen).toBe(true);
    expect(d.payload.afterProof?.dueDate).toBe(shiftDate(DAY, 3));
  });

  it("tells the student 2 days ahead, on the day and after it - each once - and the HOD once, after", async () => {
    const due = shiftDate(DAY, 3);
    expect(await sendProofReminders(db, C, shiftDate(DAY, 0))).toBe(0); // 3 days before: too early
    expect(await sendProofReminders(db, C, shiftDate(due, -2))).toBe(1);
    expect(await sendProofReminders(db, C, shiftDate(due, -1))).toBe(0); // already told for this window
    expect(await sendProofReminders(db, C, due)).toBe(1);
    expect(await sendProofReminders(db, C, due)).toBe(0); // the sweep runs every 15 minutes: nothing twice
    expect(await notes("stu1", "STUDENT_PERMISSION_PROOF_DUE")).toBe(2);
    expect(await notes("hod1", "STUDENT_PERMISSION_PROOF_OVERDUE")).toBe(0);
    expect(await sendProofReminders(db, C, shiftDate(due, 1))).toBe(2); // the student + the HOD
    expect(await sendProofReminders(db, C, shiftDate(due, 5))).toBe(0);
    expect(await notes("stu1", "STUDENT_PERMISSION_PROOF_DUE")).toBe(3);
    expect(await notes("hod1", "STUDENT_PERMISSION_PROOF_OVERDUE")).toBe(1);
  });

  it("a type with 0 days has no deadline, and is never reminded", async () => {
    ids.none = (await svc.createStudentRequest(db, stu3, input("placement-career.interviews"))).id;
    await svc.decide(db, hod, ids.none, "APPROVE");
    expect((await get(ids.none)).payload.afterProof?.dueDate).toBeUndefined();
    await sendProofReminders(db, C, shiftDate(DAY, 30));
    expect(await notes("stu3", "STUDENT_PERMISSION_PROOF_DUE")).toBe(0);
  });

  it("a type with reminders off has a due date but sends nothing", async () => {
    ids.quiet = (await svc.createStudentRequest(db, stu2, input("certifications.nptel"))).id;
    await svc.decide(db, hod, ids.quiet, "APPROVE");
    expect((await get(ids.quiet)).payload.afterProof?.dueDate).toBe(shiftDate(DAY, 2));
    await sendProofReminders(db, C, shiftDate(DAY, 2));
    await sendProofReminders(db, C, shiftDate(DAY, 9));
    expect(await notes("stu2", "STUDENT_PERMISSION_PROOF_DUE")).toBe(0);
  });

  it("stops once the proof is decided; nothing is rejected on its own", async () => {
    await svc.submitProof(db, stu1, ids.sports, [upload("stu1")]);
    await svc.reviewProof(db, hod, ids.sports, "VERIFY");
    expect((await get(ids.sports)).payload.proofOpen).toBe(false);
    expect(await sendProofReminders(db, C, shiftDate(DAY, 60))).toBe(0);
    expect((await col("approvalRequests").doc(ids.quiet).get()).data()!.status).toBe("APPROVED"); // overdue and still approved
  });
});
