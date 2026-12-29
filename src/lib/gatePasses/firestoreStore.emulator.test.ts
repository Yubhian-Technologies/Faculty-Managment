import { beforeEach, describe, expect, it } from "vitest";
import { getApp, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { createAttendanceLockWriter } from "@/lib/gatePassAttendance/lockWriter";
import { applyOnDutyToEntries, loadOnDutyDay } from "@/lib/studentAttendance/onDuty";
import { createFirestoreStore } from "./firestoreStore";
import { GatePassError } from "./errors";
import { runStoreContract } from "./storeContract";
import type { GatePass } from "./types";

// The real store on a real Firestore. Skipped unless the emulator is running:
//   firebase emulators:exec --only firestore --project demo-gp "npx vitest run src/lib/gatePasses/firestoreStore.emulator.test.ts"

const EMULATOR = !!process.env.FIRESTORE_EMULATOR_HOST;
const db = () => getFirestore(getApps().length ? getApp() : initializeApp({ projectId: "demo-gp" }));
const C = "college1";
const NOW = new Date("2026-12-07T05:00:00.000Z");

async function wipe() {
  for (const sub of await db().collection("colleges").doc(C).listCollections()) for (const d of (await sub.get()).docs) await d.ref.delete();
}

describe.skipIf(!EMULATOR)("gate pass store (real Firestore)", () => {
  beforeEach(wipe);

  runStoreContract("Firestore emulator", async () => { await wipe(); return createFirestoreStore(db()); });

  const base = (over: Partial<GatePass> = {}): GatePass => ({
    id: "p1", collegeId: C, studentId: "s1", studentUid: "u1", studentName: "A Student", rollNumber: "R1",
    department: "CSE", year: 2, section: "A", reason: "Family emergency", passDate: "2026-12-07", fromTime: "10:30", toTime: "12:00",
    status: "PENDING", approverUids: ["m1"], history: [], version: 1, createdAt: "2026-12-07T05:00:00.000Z", updatedAt: "2026-12-07T05:00:00.000Z", ...over,
  });

  it("ten simultaneous requests from one student on one day give exactly one pass", async () => {
    const store = createFirestoreStore(db());
    const results = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => store.create(C, base({ id: `race${i}` }), NOW)));
    expect(results.filter((r) => r.status === "fulfilled").length).toBe(1);
    expect((await store.listByStudent(C, "u1")).length).toBe(1);
  });

  it("two simultaneous approvals give one winner, one conflict and one pass number", async () => {
    const store = createFirestoreStore(db());
    await store.create(C, base(), NOW);
    const decide = () => store.update(C, "p1", (p) => {
      if (p.status !== "PENDING") throw new GatePassError("CONFLICT", "This request has already been decided.");
      return { next: { ...p, status: "APPROVED" }, assignPassNumber: true };
    });
    const results = await Promise.allSettled([decide(), decide()]);
    expect(results.filter((r) => r.status === "fulfilled").length).toBe(1);
    expect(results.filter((r) => r.status === "rejected").length).toBe(1);
    const saved = await store.get(C, "p1");
    expect(saved?.passNumber).toBe("GP-20261207-001");
    expect(saved?.version).toBe(2);
  });

  describe("attendance lock (one write on the day's on-duty document, in the decision's own transaction)", () => {
    const entry = (studentId: string) => ({ studentId, rollNumber: studentId, name: studentId, status: null });

    it("commits with the approval, shows up on a roster as a locked ABSENT, and is replaced / removed by later updates", async () => {
      const store = createFirestoreStore(db(), createAttendanceLockWriter(db()));
      await store.create(C, base(), NOW);
      await store.update(C, "p1", (p) => ({ next: { ...p, status: "APPROVED" }, assignPassNumber: true, lock: [3, 4] }));

      let day = await loadOnDutyDay(db(), C, "2026-12-07");
      expect(day?.byStudent.s1).toEqual({ "gatepass:p1": [3, 4] });
      const [locked, other] = applyOnDutyToEntries([entry("s1"), entry("s2")], day, 3);
      expect(locked).toMatchObject({ status: "ABSENT", locked: "GATE_PASS" });
      expect(other.status).toBeNull();
      expect(applyOnDutyToEntries([entry("s1")], day, 5)[0].status).toBeNull(); // period 5 isn't on the pass

      // A later revoke keeps only the periods that had started.
      await store.update(C, "p1", (p) => ({ next: { ...p, status: "REVOKED" }, lock: [3] }));
      day = await loadOnDutyDay(db(), C, "2026-12-07");
      expect(day?.byStudent.s1).toEqual({ "gatepass:p1": [3] });

      // A withdrawal before the first period removes it entirely.
      await store.create(C, base({ id: "p2" }), NOW);
      await store.update(C, "p2", (p) => ({ next: { ...p, status: "APPROVED" }, lock: [5] }));
      await store.update(C, "p2", (p) => ({ next: { ...p, status: "CANCELLED" }, lock: [] }));
      day = await loadOnDutyDay(db(), C, "2026-12-07");
      expect(Object.keys(day?.byStudent.s1 ?? {})).toEqual(["gatepass:p1"]); // p2's source is gone, p1's is untouched
    });

    it("writes no lock when the decision is refused", async () => {
      const store = createFirestoreStore(db(), createAttendanceLockWriter(db()));
      await store.create(C, base(), NOW);
      await store.update(C, "p1", (p) => ({ next: { ...p, status: "APPROVED" }, lock: [3] }));
      await expect(store.update(C, "p1", (p) => {
        if (p.status !== "PENDING") throw new GatePassError("CONFLICT", "This request has already been decided.");
        return { next: { ...p, status: "APPROVED" }, lock: [3, 4, 5] };
      })).rejects.toBeInstanceOf(GatePassError);
      expect((await loadOnDutyDay(db(), C, "2026-12-07"))?.byStudent.s1).toEqual({ "gatepass:p1": [3] });
    });

    it("refuses the whole decision when a lock is asked for but no writer is configured", async () => {
      const store = createFirestoreStore(db());
      await store.create(C, base(), NOW);
      await expect(store.update(C, "p1", (p) => ({ next: { ...p, status: "APPROVED" }, lock: [3] }))).rejects.toThrow(/lock writer/);
      expect((await store.get(C, "p1"))?.status).toBe("PENDING");
    });
  });
});
