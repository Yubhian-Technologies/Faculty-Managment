import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { createPermissionOnce } from "./permissionCreate";
import { describePermission, statusesFor } from "./permissionView";
import { PENDING_PERMISSION_STATUSES } from "@/types/permission";
import type { Firestore } from "firebase-admin/firestore";

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "u1", role: "PANEL_MEMBER" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));

const BASE = "colleges/c1/permissionRequests";
const doc = { uid: "u1", date: "2026-12-15", fromTime: "15:30", toTime: "16:30", status: "PENDING_HOD" as const, reason: "Bank" };
const db = () => h.db as unknown as Firestore;
const count = () => [...h.db.docs.keys()].filter((k) => k.startsWith(`${BASE}/`)).length;

beforeEach(() => { h.db = new FakeFirestore(); });

describe("idempotent submission", () => {
  it("returns the first request when the same one is sent again, even at the same moment", async () => {
    const [a, b] = await Promise.all([createPermissionOnce(db(), "c1", doc), createPermissionOnce(db(), "c1", doc)]);
    expect([a.created, b.created].sort()).toEqual([false, true]);
    expect(a.id).toBe(b.id);
    expect(count()).toBe(1);
  });
  it("finds a request saved before the key documents existed", async () => {
    h.db = new FakeFirestore({ [`${BASE}/old`]: { ...doc, status: "APPROVED" } });
    expect(await createPermissionOnce(db(), "c1", doc)).toEqual({ id: "old", status: "APPROVED", created: false });
    expect(count()).toBe(1);
  });
  it("lets a rejected or cancelled request be raised again, and different times are a new request", async () => {
    const first = await createPermissionOnce(db(), "c1", doc);
    h.db.docs.set(`${BASE}/${first.id}`, { ...doc, status: "REJECTED" });
    expect((await createPermissionOnce(db(), "c1", doc)).created).toBe(true);
    expect((await createPermissionOnce(db(), "c1", { ...doc, toTime: "17:00" })).created).toBe(true);
    expect(count()).toBe(3);
  });
});

describe("status resolution", () => {
  it("names who a pending request is with and how a decided one ended", () => {
    expect(describePermission({ status: "PENDING_PRINCIPAL", approverStage: "PRINCIPAL" }).nextAction).toBe("Principal to decide");
    expect(describePermission({ status: "REJECTED", approverStage: "HOD", decidedByName: "Ravi" }).lastAction).toBe("Rejected by Ravi");
  });
  it("keeps each view to its own statuses", () => {
    expect(statusesFor("history", "REJECTED", PENDING_PERMISSION_STATUSES)).toEqual(["REJECTED"]);
    expect(statusesFor("current", "APPROVED", PENDING_PERMISSION_STATUSES)).toEqual(PENDING_PERMISSION_STATUSES);
  });
});

describe("GET /api/leave/permissions/mine", () => {
  it("pages the caller's own history, newest day first, and nobody else's", async () => {
    const seed: Record<string, Record<string, unknown>> = {};
    for (let i = 1; i <= 25; i++) seed[`${BASE}/p${i}`] = { ...doc, date: `2026-11-${String(i).padStart(2, "0")}`, status: "APPROVED" };
    seed[`${BASE}/other`] = { ...doc, uid: "u2", status: "APPROVED" };
    seed[`${BASE}/waiting`] = doc;
    h.db = new FakeFirestore(seed);
    const { GET } = await import("@/app/api/leave/permissions/mine/route");
    const page = async (q: string) => (await GET(new Request(`http://x/api?${q}`))).json() as Promise<{ permissions: { id: string }[]; nextCursor: string | null }>;

    const first = await page("view=history");
    expect(first.permissions).toHaveLength(20);
    expect(first.permissions[0].id).toBe("p25");
    const second = await page(`view=history&cursor=${first.nextCursor}`);
    expect(second.permissions.map((p) => p.id)).toEqual(["p5", "p4", "p3", "p2", "p1"]);
    expect(second.nextCursor).toBeNull();
    expect((await page("view=history&from=2026-11-24&to=2026-11-25")).permissions.map((p) => p.id)).toEqual(["p25", "p24"]);
    expect((await page("view=current")).permissions.map((p) => p.id)).toEqual(["waiting"]);
  });
});
