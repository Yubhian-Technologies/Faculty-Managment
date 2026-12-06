import { beforeEach, describe, expect, it } from "vitest";
import { getApp, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { createFirestoreStore } from "./firestoreStore";
import { GatePassError } from "./errors";
import { runStoreContract } from "./storeContract";
import type { GatePass } from "./types";

// The real store on a real Firestore. Skipped unless the emulator is running:
//   firebase emulators:exec --only firestore --project demo-gp "npx vitest run src/lib/gatePasses/firestoreStore.emulator.test.ts"

const EMULATOR = !!process.env.FIRESTORE_EMULATOR_HOST;
const db = () => getFirestore(getApps().length ? getApp() : initializeApp({ projectId: "demo-gp" }));
const C = "college1";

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
    const results = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => store.create(C, base({ id: `race${i}` }))));
    expect(results.filter((r) => r.status === "fulfilled").length).toBe(1);
    expect((await store.listByStudent(C, "u1")).length).toBe(1);
  });

  it("two simultaneous approvals give one winner, one conflict and one pass number", async () => {
    const store = createFirestoreStore(db());
    await store.create(C, base());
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
});
