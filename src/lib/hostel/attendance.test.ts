/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/notify", () => ({ batchNotify: vi.fn(async () => undefined), notify: vi.fn(async () => undefined) }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: vi.fn() }));
vi.mock("@/lib/attendance/passkeys", () => ({
  listPasskeys: vi.fn(async () => [{ id: "cred1", label: "Pixel", createdAt: null, lastUsedAt: null }]),
  removeAllPasskeys: vi.fn(async () => 1),
  verifyAttendancePasskey: vi.fn(async () => ({ credentialId: "cred1", label: "Pixel", registeredAt: null, synced: false })),
}));

const { createBlock, addRooms, allotStudent, updateBlock } = await import("./server");
const { createCaretaker } = await import("./caretakers");
const {
  getStudentHostelAttendanceView, markStudentSelfHostelAttendance, getBlockHostelAttendance,
  markBlockHostelAttendance, getCollegeHostelAttendance,
} = await import("./attendance");

const store = new Map<string, Record<string, unknown>>();
let auto = 0;
function docRef(path: string): any {
  return {
    id: path.split("/").pop(), path,
    get: async () => snap(path),
    set: async (d: Record<string, unknown>) => { store.set(path, { ...d }); },
    update: async (d: Record<string, unknown>) => { if (!store.has(path)) throw new Error("NOT_FOUND"); store.set(path, { ...store.get(path), ...d }); },
    delete: async () => { store.delete(path); },
    collection: (n: string) => colRef(`${path}/${n}`),
  };
}
function snap(path: string) {
  const d = store.get(path);
  return { exists: d !== undefined, id: path.split("/").pop(), data: () => (d ? { ...d } : undefined), ref: docRef(path) };
}
function colRef(path: string, filters: [string, string, unknown][] = [], max = Infinity): any {
  const run = () => {
    const docs = [...store.keys()]
      .filter((k) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes("/"))
      .map((k) => snap(k))
      .filter((s) => filters.every(([f, op, v]) => (op === "==" ? s.data()?.[f] === v : v === null ? s.data()?.[f] != null : s.data()?.[f] !== v)))
      .slice(0, max);
    return { docs, size: docs.length, empty: docs.length === 0 };
  };
  return {
    isQuery: true,
    doc: (id?: string) => docRef(`${path}/${id ?? `auto${++auto}`}`),
    where: (f: string, op: string, v: unknown) => colRef(path, [...filters, [f, op, v]], max),
    limit: (n: number) => colRef(path, filters, n),
    get: async () => run(),
  };
}
let txQueue: Promise<void> = Promise.resolve();
const db: any = {
  collection: (n: string) => colRef(n),
  batch: () => {
    const ops: (() => void)[] = [];
    return {
      set: (r: any, d: any) => ops.push(() => store.set(r.path, { ...d })),
      commit: async () => ops.forEach((o) => o()),
    };
  },
  runTransaction: (fn: (tx: any) => Promise<unknown>) => {
    const run = txQueue.then(async () => {
      const writes: (() => void)[] = [];
      const tx = {
        get: async (r: any) => (r.isQuery ? r.get() : snap(r.path)),
        set: (r: any, d: any) => writes.push(() => store.set(r.path, { ...d })),
        update: (r: any, d: any) => writes.push(() => store.set(r.path, { ...store.get(r.path), ...d })),
        delete: (r: any) => writes.push(() => store.delete(r.path)),
      };
      const out = await fn(tx);
      writes.forEach((w) => w());
      return out;
    });
    txQueue = run.then(() => undefined, () => undefined);
    return run;
  },
};

const L = "loc1";
const C1 = "c1";
const C2 = "c2";
const admin: any = { role: "ADMINISTRATION", uid: "adm1", name: "Admin" };
const wardenA: any = { role: "WARDEN", uid: "wA", name: "Warden A" };
const dcw: any = { role: "DEPUTY_CHIEF_WARDEN", uid: "dcw1", name: "DCW" };

const phoneReq = new Request("https://example.com", { headers: { "user-agent": "Android Mobile" } });

let blockAId: string;

beforeEach(async () => {
  store.clear();
  store.set(`colleges/${C1}`, { locationId: L, name: "College One" });
  store.set(`colleges/${C2}`, { locationId: L, name: "College Two" });
  store.set(`colleges/${C1}/students/s1`, { name: "Ravi", rollNumber: "R1", hosteller: true, gender: "Male", status: "REGULAR", uid: "u1" });
  store.set(`colleges/${C2}/students/s2`, { name: "Kiran", rollNumber: "R2", hosteller: true, gender: "Male", status: "REGULAR", uid: "u2" });

  const a = await createBlock(db, L, { name: "Block A", code: "A", gender: "BOYS", floors: 2 }, 1);
  blockAId = a.id;
  store.set(`locations/${L}/hostelBlocks/${blockAId}`, { ...store.get(`locations/${L}/hostelBlocks/${blockAId}`), wardenUids: ["wA"] });
  await updateBlock(db, L, blockAId, { geofence: { shape: "circle", latitude: 16.566, longitude: 81.522, radiusMeters: 150 } }, 2);
  await addRooms(db, L, blockAId, [{ floor: 0, roomNo: "G01", beds: 4, ac: true }], 1);
  await allotStudent(db, L, admin, { collegeId: C1, studentId: "s1", roomId: `${blockAId}__G01`, bedNo: 1 }, 3);
  await allotStudent(db, L, admin, { collegeId: C2, studentId: "s2", roomId: `${blockAId}__G01`, bedNo: 2 }, 3);
});

describe("hostel attendance", () => {
  it("enforces block geofence and passkey on student self-check-in", async () => {
    const view = await getStudentHostelAttendanceView(db, C1, "s1", "u1");
    expect(view.allotted).toBe(true);

    // Outside geofence (~5km away) is refused.
    await expect(
      markStudentSelfHostelAttendance(db, C1, "s1", "u1", "Ravi", {
        latitude: 16.62,
        longitude: 81.522,
        passkeyResponse: { id: "cred1", authenticatorAttachment: "platform" } as any,
      }, phoneReq, Date.UTC(2026, 11, 12, 16, 0)),
    ).rejects.toThrow(/outside/i);

    // Inside geofence with phone passkey succeeds.
    const rec = await markStudentSelfHostelAttendance(db, C1, "s1", "u1", "Ravi", {
      latitude: 16.5661,
      longitude: 81.5221,
      passkeyResponse: { id: "cred1", authenticatorAttachment: "platform" } as any,
    }, phoneReq, Date.UTC(2026, 11, 12, 16, 0));
    expect(rec.status).toBe("IN");
    expect(rec.source).toBe("PASSKEY");
  });

  it("lets Wardens mark on behalf of caretakers, lets DCW/Admin view all, and scopes AO to their college only", async () => {
    const caretaker = await createCaretaker(db, L, wardenA, {
      name: "Raju", role: "CARETAKER", mobile: "9876543210", aadharNumber: "123456789012", blockId: blockAId,
    }, 10);

    await markBlockHostelAttendance(db, L, wardenA, {
      date: "2026-12-12",
      blockId: blockAId,
      onBehalfOfCaretakerId: caretaker.id,
      entries: [
        { collegeId: C1, studentId: "s1", status: "IN" },
        { collegeId: C2, studentId: "s2", status: "OUT" },
      ],
    }, 20);

    // DCW cannot mark attendance (Warden only).
    await expect(markBlockHostelAttendance(db, L, dcw, {
      date: "2026-12-12",
      blockId: blockAId,
      entries: [{ collegeId: C1, studentId: "s1", status: "IN" }],
    }, 21)).rejects.toThrow();

    // DCW and Administration see both students in Block A.
    const dcwView = await getBlockHostelAttendance(db, L, dcw, { date: "2026-12-12", blockId: blockAId });
    expect(dcwView.summary).toEqual({ total: 2, inCount: 1, outCount: 1, unmarkedCount: 0 });
    expect(dcwView.rows[0].record?.onBehalfOfCaretakerName).toContain("Raju");

    // AO for College One sees ONLY s1, never s2.
    const aoC1 = await getCollegeHostelAttendance(db, L, C1, "2026-12-12");
    expect(aoC1.rows.map((r) => r.studentId)).toEqual(["s1"]);
    expect(aoC1.summary).toEqual({ total: 1, inCount: 1, outCount: 0, unmarkedCount: 0 });
  });
});
