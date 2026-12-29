import { describe, expect, it } from "vitest";
import { GatePassError } from "./errors";
import type { GatePassStore } from "./ports";
import type { GatePass } from "./types";

// The behaviour every GatePassStore must have. Run it against the in-memory store and the
// Firestore one (emulator), so the fake used by the service tests can be trusted.

const C = "college1";
const DAY = "2026-12-07";
const NOW = new Date("2026-12-07T05:00:00.000Z"); // 10:30 IST, the base pass's start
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
      await store.create(C, pass(), NOW);
      expect((await store.get(C, "p1"))?.reason).toBe("Family emergency");
      expect(await store.get(C, "missing")).toBeNull();
      expect(await store.get("other-college", "p1")).toBeNull();
    });

    it("lets a student hold one open pass per day, and frees the slot when it ends", async () => {
      const store = await makeStore();
      await store.create(C, pass(), NOW);
      expect(await code(() => store.create(C, pass({ id: "p2" }), NOW))).toBe("CONFLICT");
      await store.create(C, pass({ id: "p3", passDate: "2026-12-08" }), NOW); // another day is fine
      await store.update(C, "p1", reject);
      await store.create(C, pass({ id: "p4" }), NOW); // slot freed by the rejection
      expect((await store.listByStudent(C, "u1")).length).toBe(3);
    });

    it("bumps the version and hands out increasing pass numbers", async () => {
      const store = await makeStore();
      await store.create(C, pass(), NOW);
      await store.create(C, pass({ id: "p2", studentId: "s2", studentUid: "u2" }), NOW);
      const a = await store.update(C, "p1", approve);
      const b = await store.update(C, "p2", approve);
      expect(a.version).toBe(2);
      expect(a.passNumber).toBe("GP-20261207-001");
      expect(b.passNumber).toBe("GP-20261207-002");
      expect((await store.get(C, "p1"))?.passNumber).toBe("GP-20261207-001");
    });

    it("checks the stored copy: a refused mutation changes nothing", async () => {
      const store = await makeStore();
      await store.create(C, pass(), NOW);
      await store.update(C, "p1", approve);
      expect(await code(() => store.update(C, "p1", (p) => { if (p.status !== "PENDING") throw new GatePassError("CONFLICT", "decided"); return approve(p); }))).toBe("CONFLICT");
      expect((await store.get(C, "p1"))?.version).toBe(2);
      expect(await code(() => store.update(C, "nope", approve))).toBe("NOT_FOUND");
    });

    it("lists by student, department and date, pending by department and by approver", async () => {
      const store = await makeStore();
      await store.create(C, pass(), NOW);
      await store.create(C, pass({ id: "p2", studentId: "s2", studentUid: "u2", department: "ECE", approverUids: ["m2"], mentorUid: "m2" }), NOW);
      await store.create(C, pass({ id: "p3", studentId: "s3", studentUid: "u3", passDate: "2026-12-01" }), NOW);
      await store.update(C, "p3", reject);
      expect((await store.listByStudent(C, "u2")).map((p) => p.id)).toEqual(["p2"]);
      expect((await store.listByDepartments(C, ["CSE"], ["2026-12-07"])).map((p) => p.id)).toEqual(["p1"]);
      expect((await store.listByDepartments(C, ["CSE", "ECE"], ["2026-12-07", "2026-12-01"])).map((p) => p.id).sort()).toEqual(["p1", "p2", "p3"]);
      expect((await store.pendingByDepartments(C, ["CSE", "ECE"], DAY)).map((p) => p.id).sort()).toEqual(["p1", "p2"]);
      expect((await store.listByApprover(C, "m2", DAY, "PENDING")).map((p) => p.id)).toEqual(["p2"]);
      expect(await store.listByApprover(C, "nobody", DAY, "PENDING")).toEqual([]);
    });

    it("lists a pass once however often its department is named", async () => {
      const store = await makeStore();
      await store.create(C, pass(), NOW);
      expect((await store.listByDepartments(C, ["CSE", "CSE"], [DAY])).map((p) => p.id)).toEqual(["p1"]);
      expect((await store.pendingByDepartments(C, ["CSE", "CSE"], DAY)).map((p) => p.id)).toEqual(["p1"]);
    });

    it("keeps other days out of the day's lists, and lists a student's and the college's passes by date", async () => {
      const store = await makeStore();
      await store.create(C, pass({ id: "old", passDate: "2026-12-04" }), NOW);
      await store.create(C, pass(), NOW);
      expect((await store.pendingByDepartments(C, ["CSE"], DAY)).map((p) => p.id)).toEqual(["p1"]);
      expect((await store.listByApprover(C, "m1", DAY, "PENDING")).map((p) => p.id)).toEqual(["p1"]);
      expect(await store.listByApprover(C, "m1", DAY, "APPROVED")).toEqual([]);
      expect((await store.listByStudentOn(C, "u1", ["2026-12-04"])).map((p) => p.id)).toEqual(["old"]);
      expect((await store.listByCollege(C, "2026-12-04", DAY, 10)).map((p) => p.id).sort()).toEqual(["old", "p1"]);
      expect((await store.listByCollege(C, DAY, DAY, 10)).map((p) => p.id)).toEqual(["p1"]);
      expect(await store.listByCollege(C, "2026-12-01", DAY, 1)).toHaveLength(1);
      expect((await store.pendingBatch(C)).map((p) => p.id).sort()).toEqual(["old", "p1"]);
      expect(await store.approvedOn(C, DAY)).toEqual([]);
      for (const id of ["old", "p1"]) await store.update(C, id, (p) => ({ next: { ...p, status: "APPROVED" } }));
      expect((await store.approvedOn(C, DAY)).map((p) => p.id)).toEqual(["p1"]); // that day only
    });

    it("a request nobody decided gives the day up: it is closed as EXPIRED in the same step", async () => {
      const store = await makeStore();
      await store.create(C, pass(), NOW);
      const later = new Date("2026-12-07T06:31:00.000Z"); // 12:01, after its end
      const { expired } = await store.create(C, pass({ id: "p2" }), later);
      expect(expired).toMatchObject({ id: "p1", status: "EXPIRED", version: 2 });
      expect((await store.get(C, "p1"))?.history.at(-1)).toMatchObject({ action: "EXPIRE", actorUid: "system" });
      expect((await store.slotHolder(C, "s1", DAY))?.id).toBe("p2");
    });

    it("an approved pass that is over gives the day up unchanged, and closing it later never frees the new pass's slot", async () => {
      const store = await makeStore();
      await store.create(C, pass(), NOW);
      await store.update(C, "p1", approve);
      const later = new Date("2026-12-07T06:31:00.000Z");
      expect(await store.create(C, pass({ id: "p2", fromTime: "14:00", toTime: "15:00" }), later)).toEqual({ expired: null });
      expect((await store.get(C, "p1"))?.status).toBe("APPROVED");
      await store.update(C, "p1", (p) => ({ next: { ...p, status: "REVOKED" as const } }));
      expect((await store.slotHolder(C, "s1", DAY))?.id).toBe("p2");
      expect(await code(() => store.create(C, pass({ id: "p3" }), later))).toBe("CONFLICT");
    });
  });
}
