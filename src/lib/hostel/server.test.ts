/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/notify", () => ({ batchNotify: vi.fn(async () => undefined), notify: vi.fn(async () => undefined) }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: vi.fn() }));

const { createBlock, updateBlock, addRooms, allotStudent, transferStudent, vacateStudent, updateRoom, bulkUpdateRooms, deleteRooms, listRooms, listAllotments, appointRep, revokeRep, listReps, getHostelStudentDetail, getCollegeHostelOverview } = await import("./server");
const { buildCollegeHostelView } = await import("./collegeView");

// Minimal in-memory Firestore: doc paths, get/set/update/delete, query by == / !=, transactions.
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
      // != null drops documents that lack the field, like Firestore.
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
    count: () => ({ get: async () => ({ data: () => ({ count: run().size }) }) }),
    get: async () => run(),
  };
}
const db: any = {
  collection: (n: string) => colRef(n),
  batch: () => { const ops: (() => void)[] = []; return { update: (r: any, d: any) => ops.push(() => store.set(r.path, { ...store.get(r.path), ...d })), set: (r: any, d: any) => ops.push(() => store.set(r.path, d)), delete: (r: any) => ops.push(() => store.delete(r.path)), commit: async () => ops.forEach((o) => o()) }; },
  // Firestore transactions are serializable: one finishes before a conflicting one commits. A queue gives the same order here.
  runTransaction: (fn: (tx: any) => Promise<unknown>, _opts?: unknown) => {
    const run = txQueue.then(() => runOne(fn));
    txQueue = run.then(() => undefined, () => undefined);
    return run;
  },
};
let txQueue: Promise<void> = Promise.resolve();
async function runOne(fn: (tx: any) => Promise<unknown>) {
  {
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
  }
}


const L = "loc1", C = "vwu";
const admin = { role: "ADMINISTRATION", uid: "admin", name: "Admin" } as any;
const wardenA = { role: "WARDEN", uid: "wA", name: "Warden A" } as any;
const stu = (id: string, gender: string, hosteller = true) => store.set(`colleges/${C}/students/${id}`, { name: id, rollNumber: id.toUpperCase(), hosteller, gender, uid: `u${id}`, status: "REGULAR" });

let boys: any, roomId: string;
beforeEach(async () => {
  store.clear();
  store.set("colleges/vwu", { locationId: L });
  stu("s1", "Male"); stu("s2", "Male"); stu("s3", "Female"); stu("s4", "Male", false);
  boys = await createBlock(db, L, { name: "Block A", code: "A", gender: "BOYS", floors: 2 }, 1);
  await addRooms(db, L, boys.id, [{ floor: 0, roomNo: "G01", beds: 2, ac: true }], 1);
  roomId = `${boys.id}__G01`;
  store.set(`locations/${L}/hostelBlocks/${boys.id}`, { ...store.get(`locations/${L}/hostelBlocks/${boys.id}`), wardenUids: ["wA"] });
});
const place = (studentId: string, bedNo: number, who = admin) => allotStudent(db, L, who, { collegeId: C, studentId, roomId, bedNo }, 2);

describe("allotment", () => {
  it("allots a hosteller of the right gender", async () => {
    const a = await place("s1", 1);
    expect(a.status).toBe("ACTIVE");
    expect((await listAllotments(db, L)).length).toBe(1);
  });
  it("refuses the other gender and a day scholar", async () => {
    await expect(place("s3", 1)).rejects.toThrow();
    await expect(place("s4", 1)).rejects.toThrow();
  });
  it("gives a bed to only one of two students asking at once", async () => {
    const r = await Promise.allSettled([place("s1", 1), place("s2", 1)]);
    expect(r.filter((x) => x.status === "fulfilled").length).toBe(1);
  });
  it("refuses a bed the room does not have and a second room for the same student", async () => {
    await expect(place("s1", 3)).rejects.toThrow();
    await place("s1", 1);
    await expect(place("s1", 2)).rejects.toThrow();
  });
  it("frees the old bed on a move and on vacate", async () => {
    await place("s1", 1);
    await transferStudent(db, L, admin, { collegeId: C, studentId: "s1", roomId, bedNo: 2 }, 3);
    await place("s2", 1);
    await vacateStudent(db, L, admin, { collegeId: C, studentId: "s1" }, 4);
    await place("s1", 2);
    expect((await listAllotments(db, L)).length).toBe(2);
  });
  it("will not shrink or close a room with students in it", async () => {
    await place("s1", 2);
    await expect(updateRoom(db, L, roomId, { beds: 1 })).rejects.toThrow();
    await expect(updateRoom(db, L, roomId, { active: false })).rejects.toThrow();
  });
  it("bulk updates AC and beds for selected rooms and refuses shrinking occupied beds", async () => {
    await addRooms(db, L, boys.id, [
      { floor: 0, roomNo: "G02", beds: 2, ac: false },
      { floor: 1, roomNo: "101", beds: 2, ac: false },
    ], 1);
    const g02 = `${boys.id}__G02`;
    const r101 = `${boys.id}__101`;
    await bulkUpdateRooms(db, L, [g02, r101], { ac: true, beds: 4 });
    const rooms = await listRooms(db, L, boys.id);
    expect(rooms.find((r) => r.id === g02)).toMatchObject({ ac: true, beds: 4 });
    expect(rooms.find((r) => r.id === r101)).toMatchObject({ ac: true, beds: 4 });

    await place("s1", 2);
    await expect(bulkUpdateRooms(db, L, [roomId, g02], { beds: 1 })).rejects.toThrow();
    // Atomic: G02 must remain at 4 beds when the batch is refused.
    expect((await listRooms(db, L, boys.id)).find((r) => r.id === g02)?.beds).toBe(4);
  });
  it("deletes empty rooms and refuses removing occupied rooms", async () => {
    await addRooms(db, L, boys.id, [
      { floor: 0, roomNo: "G02", beds: 2, ac: false },
      { floor: 1, roomNo: "101", beds: 2, ac: false },
    ], 1);
    const g02 = `${boys.id}__G02`;
    const r101 = `${boys.id}__101`;
    await place("s1", 1);
    await expect(deleteRooms(db, L, [roomId, g02])).rejects.toThrow();
    expect((await listRooms(db, L, boys.id)).length).toBe(3);

    await deleteRooms(db, L, [g02, r101]);
    expect((await listRooms(db, L, boys.id)).map((r) => r.roomNo)).toEqual(["G01"]);
  });
  it("renames a room and updates allotments and bed locks", async () => {
    await addRooms(db, L, boys.id, [{ floor: 0, roomNo: "G02", beds: 2, ac: false }], 1);
    await place("s1", 1);
    const newId = await updateRoom(db, L, roomId, { roomNo: "G101", ac: false });
    expect(newId).toBe(`${boys.id}__G101`);
    expect((await listRooms(db, L, boys.id)).map((r) => r.roomNo)).toEqual(["G02", "G101"]);
    expect((await listAllotments(db, L))[0]).toMatchObject({ studentId: "s1", roomId: newId, bedNo: 1 });
    // Bed 1 lock moved to the new room ID, so placing another student on bed 1 is still blocked.
    await expect(allotStudent(db, L, admin, { collegeId: C, studentId: "s2", roomId: newId, bedNo: 1 }, 3)).rejects.toThrow();
    // Renaming into an existing room number is refused.
    await expect(updateRoom(db, L, newId, { roomNo: "G02" })).rejects.toThrow();
  });
  it("lets a warden act only in their own blocks", async () => {
    await place("s1", 1, wardenA);
    const other = await createBlock(db, L, { name: "Block B", code: "B", gender: "BOYS", floors: 1 }, 1);
    await addRooms(db, L, other.id, [{ floor: 0, roomNo: "G01", beds: 2, ac: false }], 1);
    await expect(allotStudent(db, L, wardenA, { collegeId: C, studentId: "s2", roomId: `${other.id}__G01`, bedNo: 1 }, 2)).rejects.toThrow();
  });
});

describe("representatives", () => {
  it("appoints only a student with a room, and vacating removes the role", async () => {
    await expect(appointRep(db, L, admin, { collegeId: C, studentId: "s1" }, 2)).rejects.toThrow();
    await place("s1", 1);
    await appointRep(db, L, admin, { collegeId: C, studentId: "s1" }, 3);
    expect((await listReps(db, L)).length).toBe(1);
    await vacateStudent(db, L, admin, { collegeId: C, studentId: "s1" }, 4);
    expect((await listReps(db, L)).length).toBe(0);
    await revokeRep(db, L, admin, { collegeId: C, studentId: "s1" }).catch(() => undefined);
  });
});

describe("student detail & college overview", () => {
  it("lets a warden view students in their block / matching gender, and blocks others", async () => {
    await place("s1", 1, wardenA);
    const detail = await getHostelStudentDetail(db, L, wardenA, C, "s1");
    expect(detail.student.name).toBe("s1");
    expect(detail.allotment?.bedNo).toBe(1);
    expect(detail.room?.roomNo).toBe("G01");

    // Unallotted female hosteller cannot be viewed by a boys-block-only warden, but DCW/Admin can.
    await expect(getHostelStudentDetail(db, L, wardenA, C, "s3")).rejects.toThrow();
    const adminDetail = await getHostelStudentDetail(db, L, admin, C, "s3");
    expect(adminDetail.student.name).toBe("s3");
    expect(adminDetail.allotment).toBeNull();
  });

  it("summarizes allotted and unallotted hostellers for Principal / AO", async () => {
    await place("s1", 1);
    const ov = await getCollegeHostelOverview(db, L, C);
    expect(ov.totals).toEqual({ students: 1, unallotted: 2 });
    expect(ov.students[0]).toMatchObject({ studentId: "s1", room: "G01", bedNo: 1, ac: true });
    expect(ov.unallotted.map((u) => u.studentId).sort()).toEqual(["s2", "s3"]);
  });

  it("shows explicitly assigned blocks (collegeIds) to Principal/VP/AO even with 0 students, and blocks allotment to other colleges", async () => {
    store.set("colleges/other", { locationId: L, name: "Other College" });
    const dedicatedC = await createBlock(db, L, { name: "Block B", code: "B", gender: "BOYS", floors: 2, collegeIds: [C] }, 3);
    const dedicatedOther = await createBlock(db, L, { name: "Block C", code: "C", gender: "BOYS", floors: 2, collegeIds: ["other"] }, 3);
    await addRooms(db, L, dedicatedOther.id, [{ floor: 0, roomNo: "G01", beds: 2, ac: false }], 3);

    const viewBefore = await buildCollegeHostelView(db, L, C, new URLSearchParams("summaryOnly=true"));
    expect(viewBefore.blocks.map((b) => b.id)).toEqual([dedicatedC.id]);

    // Student from C cannot be allotted to a block assigned strictly to "other"
    await expect(allotStudent(db, L, admin, { collegeId: C, studentId: "s1", roomId: `${dedicatedOther.id}__G01`, bedNo: 1 }, 4)).rejects.toThrow();

    // Admin updates Block A via updateBlock to include C -> now both Block A and Block B show up
    await updateBlock(db, L, boys.id, { collegeIds: [C, "other"] }, 5);
    const viewAfter = await buildCollegeHostelView(db, L, C, new URLSearchParams("summaryOnly=true"));
    expect(viewAfter.blocks.map((b) => b.id)).toEqual([boys.id, dedicatedC.id]);
  });
});
