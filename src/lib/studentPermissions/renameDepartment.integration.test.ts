import { beforeAll, describe, expect, it } from "vitest";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import type { Firestore } from "firebase-admin/firestore";
import { cascadeDepartmentRename } from "@/lib/departments/renameCascade";
import { renameDepartmentInPermissions } from "./renameDepartment";
import { PERMISSION_KIND } from "./types";

// A department rename against the Firestore EMULATOR (skipped without FIRESTORE_EMULATOR_HOST): open requests and the
// department's own routing settings follow the new name, and nothing of another department or another kind moves.

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST;
const C = `rename-${Date.now().toString(36)}`;
let db: Firestore;
const col = (name: string) => db.collection("colleges").doc(C).collection(name);
const request = (id: string, over: Record<string, unknown> = {}) => col("approvalRequests").doc(id).set({
  kind: PERMISSION_KIND, status: "PENDING", scope: "CSE", pendingKey: "HOD|CSE", version: 3, updatedAt: "2026-12-01T00:00:00.000Z",
  payload: { ownerDepartment: "CSE", studentIds: ["s1"], students: [{ id: "s1", department: "CSE" }] }, ...over,
});
const get = async (id: string) => (await col("approvalRequests").doc(id).get()).data() as Record<string, unknown>;

describe.skipIf(!RUN)("department rename: student permissions (emulator)", () => {
  beforeAll(async () => {
    const app = getApps().find((a) => a.name === "rename-int") ?? initializeApp({ projectId: "demo-fms" }, "rename-int");
    db = getFirestore(app);
    await db.collection("colleges").doc(C).set({ name: "Test College" });
    await col("departments").doc("cse").set({ name: "COMPUTER SCIENCE" }); // the rename has already committed
    await col("departments").doc("ece").set({ name: "ECE" });
    await request("open");                                                    // waiting at CSE's HOD
    await request("approved", { status: "APPROVED", pendingKey: null });      // finished, still carries the name
    await request("owner-only", { scope: "ECE", pendingKey: "HOD|ECE", payload: { ownerDepartment: "CSE", studentIds: ["s9"], students: [{ id: "s9", department: "ECE" }] } });
    await request("other-dept", { scope: "ECE", pendingKey: "HOD|ECE", payload: { ownerDepartment: "ECE", studentIds: ["s8"], students: [{ id: "s8", department: "ECE" }] } });
    await col("approvalRequests").doc("other-kind").set({ kind: "HOD_MEETING", scope: "CSE", pendingKey: "PRINCIPAL|CSE", payload: {}, version: 1 });
    await col("settings").doc("studentPermissionConfig").set({
      enabled: true, college: {}, departments: { CSE: { hodCanConfigure: true, override: { limits: { maxBackdateDays: 3 } } }, ECE: { hodCanConfigure: false } },
    });
  }, 30000);

  it("moves open and finished requests to the new name, with the inbox key", async () => {
    const out = await renameDepartmentInPermissions(db, C, "CSE", "COMPUTER SCIENCE");
    expect(out.requests).toBe(3); // open, approved and owner-only; not other-dept, not the other kind
    expect(await get("open")).toMatchObject({
      scope: "COMPUTER SCIENCE", pendingKey: "HOD|COMPUTER SCIENCE", version: 4,
      payload: { ownerDepartment: "COMPUTER SCIENCE", students: [{ id: "s1", department: "COMPUTER SCIENCE" }] },
    });
    expect(await get("approved")).toMatchObject({ scope: "COMPUTER SCIENCE", pendingKey: null });
  });

  it("changes the year owner of another department's request and nothing else in it", async () => {
    expect(await get("owner-only")).toMatchObject({
      scope: "ECE", pendingKey: "HOD|ECE", payload: { ownerDepartment: "COMPUTER SCIENCE", students: [{ id: "s9", department: "ECE" }] },
    });
  });

  it("leaves other departments and other kinds exactly as they were", async () => {
    expect(await get("other-dept")).toMatchObject({ scope: "ECE", pendingKey: "HOD|ECE", version: 3 });
    expect(await get("other-kind")).toMatchObject({ scope: "CSE", pendingKey: "PRINCIPAL|CSE", version: 1 });
  });

  it("moves the department's own routing settings to the new name", async () => {
    const cfg = (await col("settings").doc("studentPermissionConfig").get()).data() as { departments: Record<string, unknown> };
    expect(Object.keys(cfg.departments).sort()).toEqual(["COMPUTER SCIENCE", "ECE"]);
    expect(cfg.departments["COMPUTER SCIENCE"]).toEqual({ hodCanConfigure: true, override: { limits: { maxBackdateDays: 3 } } });
    expect(cfg.departments.ECE).toEqual({ hodCanConfigure: false });
  });

  it("is safe to run again: nothing left to change", async () => {
    const again = await renameDepartmentInPermissions(db, C, "CSE", "COMPUTER SCIENCE");
    expect(again).toMatchObject({ requests: 0, config: "none" });
    expect((await get("open")).version as number).toBe(4);
  });

  it("keeps the settings under the old name when the new name already has settings of its own", async () => {
    const c2 = `${C}-b`;
    await db.collection("colleges").doc(c2).collection("settings").doc("studentPermissionConfig").set({
      enabled: true, college: {}, departments: { OLD: { hodCanConfigure: true }, NEW: { hodCanConfigure: false } },
    });
    const out = await renameDepartmentInPermissions(db, c2, "OLD", "NEW");
    expect(out.config).toBe("conflict");
    const cfg = (await db.collection("colleges").doc(c2).collection("settings").doc("studentPermissionConfig").get()).data() as { departments: Record<string, unknown> };
    expect(cfg.departments).toEqual({ OLD: { hodCanConfigure: true }, NEW: { hodCanConfigure: false } });
  });

  it("is part of the department rename itself", async () => {
    const c3 = `${C}-c`;
    const ref = db.collection("colleges").doc(c3);
    await ref.collection("departments").doc("d1").set({ name: "MECHANICAL" });
    await ref.collection("approvalRequests").doc("r1").set({ kind: PERMISSION_KIND, status: "PENDING", scope: "MECH", pendingKey: "HOD|MECH", version: 1, payload: { ownerDepartment: "MECH", students: [] } });
    await ref.collection("settings").doc("studentPermissionConfig").set({ enabled: true, college: {}, departments: { MECH: { hodCanConfigure: true } } });
    const result = await cascadeDepartmentRename(db as never, c3, "MECH", "MECHANICAL", "d1");
    expect(result.failedStep).toBeUndefined();
    expect(result.completedSteps).toEqual(expect.arrayContaining(["approvalRequests[student permissions] + settings.studentPermissionConfig"]));
    expect((await ref.collection("approvalRequests").doc("r1").get()).data()).toMatchObject({ scope: "MECHANICAL", pendingKey: "HOD|MECHANICAL" });
    expect(Object.keys(((await ref.collection("settings").doc("studentPermissionConfig").get()).data() as { departments: object }).departments)).toEqual(["MECHANICAL"]);
  });
});
