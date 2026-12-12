/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/notify", () => ({ batchNotify: vi.fn(async () => undefined), notify: vi.fn(async () => undefined) }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: vi.fn() }));

const { createBlock, addRooms, allotStudent, listRooms, listAllotments } = await import("./server");
const { checkRoomImport, applyRoomImport, checkAllotmentImport, applyAllotmentImport, parseFloorInput, parseAcInput } = await import("./bulkImport");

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
    add: async (d: Record<string, unknown>) => { const r = docRef(`${path}/auto${++auto}`); await r.set(d); return r; },
    where: (f: string, op: string, v: unknown) => colRef(path, [...filters, [f, op, v]], max),
    limit: (n: number) => colRef(path, filters, n),
    get: async () => run(),
  };
}
let txQueue: Promise<void> = Promise.resolve();
const db: any = {
  collection: (n: string) => colRef(n),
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
const C = "vwu";
const admin: any = { role: "ADMINISTRATION", uid: "admin", name: "Admin" };
const wardenA: any = { role: "WARDEN", uid: "wA", name: "Warden A" };

let boysId: string;
let girlsId: string;

beforeEach(async () => {
  store.clear();
  store.set(`colleges/${C}`, { locationId: L, name: "Vishnu Institute", code: "VIT" });
  store.set(`colleges/${C}/students/s1`, { name: "Ravi", rollNumber: "24A001", hosteller: true, gender: "Male", status: "REGULAR", uid: "u1" });
  store.set(`colleges/${C}/students/s2`, { name: "Kiran", rollNumber: "24A002", hosteller: true, gender: "Male", status: "REGULAR", uid: "u2" });
  store.set(`colleges/${C}/students/s3`, { name: "Sita", rollNumber: "24A003", hosteller: true, gender: "Female", status: "REGULAR", uid: "u3" });
  store.set(`colleges/${C}/students/s4`, { name: "Day", rollNumber: "24A004", hosteller: false, gender: "Male", status: "REGULAR", uid: "u4" });
  store.set(`colleges/${C}/students/s5`, { name: "Gita", rollNumber: "24A005", hosteller: true, gender: "Female", status: "REGULAR", uid: "u5" });

  const b = await createBlock(db, L, { name: "Boys Block A", code: "BA", gender: "BOYS", floors: 3 }, 1);
  const g = await createBlock(db, L, { name: "Girls Block A", code: "GA", gender: "GIRLS", floors: 2 }, 1);
  boysId = b.id;
  girlsId = g.id;
  store.set(`locations/${L}/hostelBlocks/${boysId}`, { ...store.get(`locations/${L}/hostelBlocks/${boysId}`), wardenUids: ["wA"] });
});

describe("room Excel import", () => {
  it("parses floors and AC flags cleanly", () => {
    expect(parseFloorInput("Ground")).toBe(0);
    expect(parseFloorInput("0")).toBe(0);
    expect(parseFloorInput("2")).toBe(2);
    expect(Number.isNaN(parseFloorInput("abc"))).toBe(true);
    expect(parseAcInput("Yes")).toBe(true);
    expect(parseAcInput("Non-AC")).toBe(false);
    expect(parseAcInput("")).toBe(false);
    expect(parseAcInput("maybe")).toBeNull();
  });

  it("validates duplicates, existing rooms, and floor bounds, then applies valid rows", async () => {
    await addRooms(db, L, boysId, [{ floor: 0, roomNo: "G01", beds: 4, ac: false }], 1);
    const rows = [
      { rowNumber: 2, block: "BA", floor: "0", roomNo: "G01", ac: "No", beds: "4" }, // exists
      { rowNumber: 3, block: "BA", floor: "0", roomNo: "G02", ac: "Yes", beds: "2" }, // ok
      { rowNumber: 4, block: "BA", floor: "0", roomNo: "G02", ac: "Yes", beds: "2" }, // dup in file
      { rowNumber: 5, block: "BA", floor: "5", roomNo: "501", ac: "No", beds: "4" }, // floor out of range
      { rowNumber: 6, block: "", floor: "1", roomNo: "101", ac: "No", beds: "4" }, // fallback to girlsId
    ];
    const checked = await checkRoomImport(db, L, rows, girlsId);
    expect(checked.map((r) => r.status)).toEqual(["PROBLEM", "READY", "PROBLEM", "PROBLEM", "READY"]);

    const applied = await applyRoomImport(db, L, rows, girlsId, 10);
    expect(applied.added).toBe(2);
    expect((await listRooms(db, L, boysId)).map((r) => r.roomNo)).toEqual(["G01", "G02"]);
    expect((await listRooms(db, L, girlsId)).map((r) => r.roomNo)).toEqual(["101"]);
  });
});

describe("allotment Excel import", () => {
  beforeEach(async () => {
    await addRooms(db, L, boysId, [{ floor: 0, roomNo: "G01", beds: 2, ac: true }], 1);
    await addRooms(db, L, girlsId, [{ floor: 0, roomNo: "G01", beds: 2, ac: false }], 1);
    await allotStudent(db, L, admin, { collegeId: C, studentId: "s2", roomId: `${boysId}__G01`, bedNo: 2 }, 2);
  });

  it("catches gender mismatch, day scholar, occupied bed, duplicate student/bed, and warden block scope", async () => {
    const rows = [
      { rowNumber: 2, college: "VIT", regdNo: "24A001", block: "BA", roomNo: "G01", bedNo: "1" }, // ok
      { rowNumber: 3, college: "VIT", regdNo: "24A002", block: "BA", roomNo: "G01", bedNo: "1" }, // already allotted
      { rowNumber: 4, college: "VIT", regdNo: "24A005", block: "BA", roomNo: "G01", bedNo: "2" }, // gender mismatch
      { rowNumber: 5, college: "VIT", regdNo: "24A004", block: "BA", roomNo: "G01", bedNo: "2" }, // day scholar
      { rowNumber: 6, college: "VIT", regdNo: "24A003", block: "GA", roomNo: "G01", bedNo: "1" }, // girls block (wardenA not assigned)
      { rowNumber: 7, college: "VIT", regdNo: "24A001", block: "BA", roomNo: "G01", bedNo: "2" }, // duplicate in file
    ];

    const wardenCheck = await checkAllotmentImport(db, L, wardenA, rows);
    expect(wardenCheck.map((r) => r.status)).toEqual(["READY", "PROBLEM", "PROBLEM", "PROBLEM", "PROBLEM", "PROBLEM"]);
    expect(wardenCheck[4].message).toContain("not assigned");
    expect(wardenCheck[5].message).toContain("more than once");

    const applied = await applyAllotmentImport(db, L, wardenA, rows, undefined, 20);
    expect(applied.allotted).toBe(1);
    expect((await listAllotments(db, L)).map((a) => a.studentId).sort()).toEqual(["s1", "s2"]);
  });
});
