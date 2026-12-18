/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/notify", () => ({ batchNotify: vi.fn(async () => undefined), notify: vi.fn(async () => undefined) }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: vi.fn() }));

const { createBlock, addRooms, allotStudent } = await import("./server");
const { createHostelIncident, updateHostelIncident, respondHostelIncident, listHostelIncidents, listCollegeHostelIncidents } = await import("./incidents");
const { buildHostelIncidentReportHTML } = await import("@/lib/pdf/hostelIncidentReportTemplate");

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
const dcw: any = { role: "DEPUTY_CHIEF_WARDEN", uid: "dcw1", name: "DCW" };
const wardenA: any = { role: "WARDEN", uid: "wA", name: "Warden A" };
const wardenB: any = { role: "WARDEN", uid: "wB", name: "Warden B" };

let blockAId: string;
let blockBId: string;

beforeEach(async () => {
  store.clear();
  store.set(`colleges/${C1}`, { locationId: L, name: "College One" });
  store.set(`colleges/${C2}`, { locationId: L, name: "College Two" });
  store.set(`colleges/${C1}/students/s1`, {
    name: "Ravi", rollNumber: "24A001", department: "CSE", course: "B.Tech", year: 2, hosteller: true, gender: "Male", status: "REGULAR", uid: "u1",
  });
  store.set(`colleges/${C2}/students/s2`, {
    name: "Sita", rollNumber: "24B001", department: "ECE", course: "B.Tech", year: 1, hosteller: true, gender: "Female", status: "REGULAR", uid: "u2",
  });

  const a = await createBlock(db, L, { name: "Boys Block A", code: "BA", gender: "BOYS", floors: 2 }, 1);
  const b = await createBlock(db, L, { name: "Girls Block B", code: "GB", gender: "GIRLS", floors: 2 }, 1);
  blockAId = a.id;
  blockBId = b.id;
  store.set(`locations/${L}/hostelBlocks/${blockAId}`, { ...store.get(`locations/${L}/hostelBlocks/${blockAId}`), wardenUids: ["wA"] });
  store.set(`locations/${L}/hostelBlocks/${blockBId}`, { ...store.get(`locations/${L}/hostelBlocks/${blockBId}`), wardenUids: ["wB"] });
  await addRooms(db, L, blockAId, [{ floor: 1, roomNo: "101", beds: 4, ac: true }], 1);
  await addRooms(db, L, blockBId, [{ floor: 0, roomNo: "G02", beds: 4, ac: false }], 1);
  await allotStudent(db, L, admin, { collegeId: C1, studentId: "s1", roomId: `${blockAId}__101`, bedNo: 2 }, 2);
  await allotStudent(db, L, admin, { collegeId: C2, studentId: "s2", roomId: `${blockBId}__G02`, bedNo: 1 }, 2);
});

describe("daily hostel incident reports", () => {
  it("only lets DCW write/update reports and auto-attaches student & room details", async () => {
    await expect(createHostelIncident(db, L, wardenA, {
      collegeId: C1, studentId: "s1", date: "2026-12-12", whatHappened: "Noise", actionTaken: "Warned",
    }, 10)).rejects.toThrow();

    await expect(createHostelIncident(db, L, admin, {
      collegeId: C1, studentId: "s1", date: "2026-12-12", whatHappened: "Noise", actionTaken: "Warned",
    }, 10)).rejects.toThrow();

    const r1 = await createHostelIncident(db, L, dcw, {
      collegeId: C1,
      studentId: "s1",
      date: "2026-12-12",
      time: "22:30",
      category: "Discipline",
      whatHappened: "Late return without permission",
      actionTaken: "Counselled student and informed parents",
      status: "OPEN",
    }, 20);

    expect(r1.studentName).toBe("Ravi");
    expect(r1.regdNo).toBe("24A001");
    expect(r1.blockName).toBe("Boys Block A");
    expect(r1.roomNo).toBe("101");
    expect(r1.floor).toBe(1);
    expect(r1.bedNo).toBe(2);
    expect(r1.collegeName).toBe("College One");

    const updated = await updateHostelIncident(db, L, dcw, r1.id, { status: "RESOLVED", actionTaken: "Parents visited; resolved." }, 30);
    expect(updated.status).toBe("RESOLVED");
    expect(updated.actionTaken).toBe("Parents visited; resolved.");
  });

  it("scopes visibility accurately across Admin, DCW, Wardens, AO, and Principal/VP", async () => {
    await createHostelIncident(db, L, dcw, {
      collegeId: C1, studentId: "s1", date: "2026-12-12", whatHappened: "Window broken", actionTaken: "Repair raised",
    }, 20);
    await createHostelIncident(db, L, dcw, {
      collegeId: C2, studentId: "s2", date: "2026-12-12", whatHappened: "Medical emergency", actionTaken: "Taken to clinic",
    }, 21);

    // DCW and Administration see all incidents across blocks & colleges.
    expect((await listHostelIncidents(db, L, dcw)).length).toBe(2);
    expect((await listHostelIncidents(db, L, admin)).length).toBe(2);

    // Each Warden sees only incidents in their assigned blocks.
    const wA = await listHostelIncidents(db, L, wardenA);
    expect(wA.map((r) => r.studentId)).toEqual(["s1"]);
    const wB = await listHostelIncidents(db, L, wardenB);
    expect(wB.map((r) => r.studentId)).toEqual(["s2"]);

    // College AO / Principal / VP see only their own college's students.
    const c1 = await listCollegeHostelIncidents(db, L, C1);
    expect(c1.map((r) => r.studentId)).toEqual(["s1"]);
    const c2 = await listCollegeHostelIncidents(db, L, C2);
    expect(c2.map((r) => r.studentId)).toEqual(["s2"]);
  });

  it("supports selecting multiple students per incident and updating them cleanly", async () => {
    store.set(`colleges/${C1}/students/s3`, {
      name: "Kiran", rollNumber: "24A002", department: "ECE", course: "B.Tech", year: 2, hosteller: true, gender: "Male", status: "REGULAR", uid: "u3",
    });
    await addRooms(db, L, blockBId, [{ floor: 0, roomNo: "G03", beds: 4, ac: false }], 1);
    await allotStudent(db, L, admin, { collegeId: C1, studentId: "s3", roomId: `${blockAId}__101`, bedNo: 3 }, 3);

    const multi = await createHostelIncident(db, L, dcw, {
      collegeId: C1,
      studentIds: ["s1", "s3"],
      otherPersons: "Mr. Akhil (Day Scholar)",
      date: "2026-12-15",
      category: "Discipline",
      whatHappened: "Group altercation after 10 PM",
      actionTaken: "Apology letters collected from both students",
      status: "OPEN",
    }, 40);

    expect(multi.studentIds).toEqual(["s1", "s3"]);
    expect(multi.students?.map((s) => `${s.studentName}:${s.roomNo}:${s.bedNo}`)).toEqual(["Ravi:101:2", "Kiran:101:3"]);
    expect(multi.blockIds).toEqual([blockAId]);
    expect(multi.otherPersons).toBe("Mr. Akhil (Day Scholar)");

    const byBlock = await listHostelIncidents(db, L, dcw, { blockId: blockAId });
    expect(byBlock.some((r) => r.id === multi.id)).toBe(true);

    const edited = await updateHostelIncident(db, L, dcw, multi.id, {
      studentIds: ["s3"],
      otherPersons: "",
      status: "RESOLVED",
    }, 50);
    expect(edited.studentIds).toEqual(["s3"]);
    expect(edited.studentName).toBe("Kiran");
    expect(edited.otherPersons).toBe("");
    expect(edited.status).toBe("RESOLVED");
  });

  it("allows empty actionTaken while OPEN, lets Admin and College roles respond/resolve, and keeps Warden view-only", async () => {
    await expect(createHostelIncident(db, L, dcw, {
      collegeId: C1,
      studentId: "s1",
      date: "2026-12-16",
      whatHappened: "Damaged corridor switch",
      actionTaken: "",
      status: "RESOLVED",
    }, 100)).rejects.toThrow(/action taken/i);

    const openReport = await createHostelIncident(db, L, dcw, {
      collegeId: C1,
      studentId: "s1",
      date: "2026-12-16",
      whatHappened: "Late return from outing",
      actionTaken: "",
      status: "OPEN",
    }, 110);
    expect(openReport.status).toBe("OPEN");
    expect(openReport.actionTaken).toBe("");
    expect(openReport.actionHistory).toEqual([]);

    // Warden cannot act on incident reports.
    await expect(respondHostelIncident(db, L, wardenA, openReport.id, {
      actionTaken: "Checked",
      status: "RESOLVED",
    }, 120)).rejects.toThrow(/permission/i);

    // Administration adds a follow-up while keeping it OPEN.
    const followUp = await respondHostelIncident(db, L, admin, openReport.id, {
      actionTaken: "Informed parents; awaiting undertaking letter.",
      status: "OPEN",
    }, 130);
    expect(followUp.status).toBe("OPEN");
    expect(followUp.actionTaken).toBe("Informed parents; awaiting undertaking letter.");
    expect(followUp.actionHistory?.length).toBe(1);
    expect(followUp.resolvedByName).toBeNull();

    // Another college's Principal/AO cannot act on College One's incident.
    const principalC2 = { uid: "p2", name: "Dr. Rao", role: "PRINCIPAL" };
    await expect(respondHostelIncident(db, L, principalC2, openReport.id, {
      actionTaken: "Trying wrong college",
      status: "RESOLVED",
    }, 140, C2)).rejects.toThrow(/your college/i);

    // College One's Principal resolves the incident and records attribution.
    const principalC1 = { uid: "p1", name: "Dr. Sharma", role: "PRINCIPAL" };
    const resolved = await respondHostelIncident(db, L, principalC1, openReport.id, {
      actionTaken: "Undertaking received; student counselled and cleared.",
      status: "RESOLVED",
    }, 150, C1);
    expect(resolved.status).toBe("RESOLVED");
    expect(resolved.resolvedByUid).toBe("p1");
    expect(resolved.resolvedByName).toBe("Dr. Sharma");
    expect(resolved.resolvedByRole).toBe("PRINCIPAL");
    expect(resolved.resolvedAtMs).toBe(150);
    expect(resolved.actionHistory?.map((e) => `${e.byName}:${e.byRole}:${e.status}`)).toEqual([
      "Admin:ADMINISTRATION:OPEN",
      "Dr. Sharma:PRINCIPAL:RESOLVED",
    ]);

    const rangeHtml = buildHostelIncidentReportHTML({
      incidents: [resolved],
      fromDate: "2026-12-01",
      toDate: "2026-12-16",
      downloadDateIso: "2026-12-16",
    });
    expect(rangeHtml).toContain("CONSOLIDATED REPORT ON HOSTEL INCIDENTS – 01-12-2026 TO 16-12-2026");
    expect(rangeHtml).toContain("Admin (Administration)");
    expect(rangeHtml).toContain("Dr. Sharma (Principal)");
  });
});
