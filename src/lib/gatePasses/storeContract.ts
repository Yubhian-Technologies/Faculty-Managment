import { describe, expect, it } from "vitest";
import { GatePassError } from "./errors";
import type { GatePassStore } from "./ports";
import type { GatePass } from "./types";

// The behaviour every GatePassStore must have. Run it against the in-memory store and the
// Firestore one (emulator), so the fake used by the service tests can be trusted.

const C = "college1";
const pass = (over: Partial<GatePass> = {}): GatePass => ({
  id: "p1", collegeId: C, studentId: "s1", studentUid: "u1", studentName: "A Student", rollNumber: "R1",
  department: "CSE", year: 2, section: "A", reason: "Family emergency", passDate: "2026-12-07", fromTime: "10:30", toTime: "12:00",
  status: "PENDING", approverUids: ["m1"], mentorUid: "m1", history: [], version: 1, createdAt: "2026-12-07T05:00:00.000Z", updatedAt: "2026-12-07T05:00:00.000Z",
  ...over,
});
const approve = (p: GatePass) => ({ next: { ...p, status: "APPROVED" as const }, assignPassNumber: true });
const reject = (p: GatePass) => ({ next: { ...p, status: "REJECTED" as const } });
const code = async (run: () => Promise<unknown>) => { try { await run(); return null; } catch (e) { return e instanceof GatePassError ? e.code : "OTHER"; } };

export function runStoreContract(label: string, makeStore: () => Promise<GatePassStore> | GatePassStore) {
  describe(`GatePassStore contract: ${label}`, () => {
    it("creates a pass and reads it back", async () => {
      const store = await makeStore();
      await store.create(C, pass());
      expect((await store.get(C, "p1"))?.reason).toBe("Family emergency");
      expect(await store.get(C, "missing")).toBeNull();
      expect(await store.get("other-college", "p1")).toBeNull();
    });

    it("lets a student hold one open pass per day, and frees the slot when it ends", async () => {
      const store = await makeStore();
      await store.create(C, pass());
      expect(await code(() => store.create(C, pass({ id: "p2" })))).toBe("CONFLICT");
      await store.create(C, pass({ id: "p3", passDate: "2026-12-08" })); // another day is fine
      await store.update(C, "p1", reject);
      await store.create(C, pass({ id: "p4" })); // slot freed by the rejection
      expect((await store.listByStudent(C, "u1")).length).toBe(3);
    });

    it("bumps the version and hands out increasing pass numbers", async () => {
      const store = await makeStore();
      await store.create(C, pass());
      await store.create(C, pass({ id: "p2", studentId: "s2", studentUid: "u2" }));
      const a = await store.update(C, "p1", approve);
      const b = await store.update(C, "p2", approve);
      expect(a.version).toBe(2);
      expect(a.passNumber).toBe("GP-20261207-001");
      expect(b.passNumber).toBe("GP-20261207-002");
      expect((await store.get(C, "p1"))?.passNumber).toBe("GP-20261207-001");
    });

    it("checks the stored copy: a refused mutation changes nothing", async () => {
      const store = await makeStore();
      await store.create(C, pass());
      await store.update(C, "p1", approve);
      expect(await code(() => store.update(C, "p1", (p) => { if (p.status !== "PENDING") throw new GatePassError("CONFLICT", "decided"); return approve(p); }))).toBe("CONFLICT");
      expect((await store.get(C, "p1"))?.version).toBe(2);
      expect(await code(() => store.update(C, "nope", approve))).toBe("NOT_FOUND");
    });

    it("lists by student, department and date, pending by department and by approver", async () => {
      const store = await makeStore();
      await store.create(C, pass());
      await store.create(C, pass({ id: "p2", studentId: "s2", studentUid: "u2", department: "ECE", approverUids: ["m2"], mentorUid: "m2" }));
      await store.create(C, pass({ id: "p3", studentId: "s3", studentUid: "u3", passDate: "2026-12-01" }));
      await store.update(C, "p3", reject);
      expect((await store.listByStudent(C, "u2")).map((p) => p.id)).toEqual(["p2"]);
      expect((await store.listByDepartments(C, ["CSE"], ["2026-12-07"])).map((p) => p.id)).toEqual(["p1"]);
      expect((await store.listByDepartments(C, ["CSE", "ECE"], ["2026-12-07", "2026-12-01"])).map((p) => p.id).sort()).toEqual(["p1", "p2", "p3"]);
      expect((await store.pendingByDepartments(C, ["CSE", "ECE"])).map((p) => p.id).sort()).toEqual(["p1", "p2"]);
      expect((await store.pendingByApprover(C, "m2")).map((p) => p.id)).toEqual(["p2"]);
      expect(await store.pendingByApprover(C, "nobody")).toEqual([]);
    });
  });
}
