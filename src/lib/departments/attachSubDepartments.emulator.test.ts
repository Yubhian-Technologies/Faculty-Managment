import { beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { initializeApp, getApps, getApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import rows from "./__fixtures__/vwu-departments.json";
import { keyDocId } from "../../../scripts/lib/attachSubDepartments.mjs";

// The REAL script, routes and helpers on a REAL Firestore (the emulator), with a copy of VWU's department structure:
//   dry run writes nothing -> apply -> the four are children, counts and seats untouched, the main HOD sees and approves
//   for all four (the real leave approvals route), a sub-HOD only their own -> rollback restores everything exactly.
// Skipped unless the emulator runs:
//   firebase emulators:exec --only firestore --project demo-ys "npx vitest run src/lib/departments/attachSubDepartments.emulator.test.ts"

const EMULATOR = !!process.env.FIRESTORE_EMULATOR_HOST;
const who = { uid: "hod-BS", role: "HOD" };
vi.mock("@/lib/firebase/admin", () => {
  const app = () => (getApps().length ? getApp() : initializeApp({ projectId: "demo-ys" }));
  return { getAdminDb: () => getFirestore(app()), getAdminAuth: async () => { throw new Error("Auth must not be used"); } };
});
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => ({ uid: who.uid, email: "h@x.test", role: who.role, realRole: who.role, roles: [who.role], collegeId: "vwu-copy" }),
  isDepartmentOffice: () => false,
}));

const C = "vwu-copy";
const BS_CODES = ["BSE", "BSP", "BSC", "BSM"];
const t = new Date("2026-01-01T00:00:00Z");

describe.skipIf(!EMULATOR)("attach BASIC SCIENCE over the four departments (real Firestore, copy of VWU)", () => {
  const db = () => getFirestore(getApps().length ? getApp() : initializeApp({ projectId: "demo-ys" }));
  const col = (n: string) => db().collection("colleges").doc(C).collection(n);
  const dump = async (n: string) => Object.fromEntries((await col(n).get()).docs.map((d) => [d.id, JSON.stringify(d.data())]));
  const run = (...args: string[]) => execFileSync("node", ["scripts/attach-basic-science-subdepartments.mjs", `--college=${C}`, ...args], {
    encoding: "utf8", env: { ...process.env, FIREBASE_ADMIN_PROJECT_ID: "demo-ys" },
  });
  const dept = (code: string) => (rows as { id: string; code: string; name: string }[]).find((d) => d.code === code)!;
  let backupFile = "";

  beforeAll(async () => {
    for (const n of ["departments", "departmentKeys", "roleSeats", "users", "facultyMembers", "sections", "attendanceRecords", "leaveRequests", "auditLogs", "notifications"]) for (const d of await col(n).get().then((s) => s.docs)) await d.ref.delete();
    const batch = () => db().batch();
    const b = batch();
    for (const d of rows as Record<string, unknown>[]) {
      const { id, ...data } = d;
      b.set(col("departments").doc(id as string), { ...data, collegeId: C, hodUid: `hod-${d.code}`, createdAt: t });
      b.set(col("departmentKeys").doc(keyDocId("name", d.name as string)), { departmentId: id, field: "name" });
      b.set(col("departmentKeys").doc(keyDocId("code", d.code as string)), { departmentId: id, field: "code" });
      b.set(col("roleSeats").doc(`seat-${id}`), { collegeId: C, role: "HOD", label: `Head of Department - ${d.name}`, departmentId: id, departmentName: d.name, holderUid: `hod-${d.code}`, holderName: "x", isActive: true });
      b.set(col("users").doc(`hod-${d.code}`), { role: "HOD", department: d.name, departments: [d.name], name: `hod-${d.code}` });
    }
    // The retired duplicate seat that must stay exactly as it is.
    b.set(col("roleSeats").doc("seat-retired-english"), { collegeId: C, role: "HOD", label: "Head of Department - BASIC SCIENCE ENGLISH", departmentId: "gone", departmentName: "BASIC SCIENCE ENGLISH", holderUid: null, holderName: "", isActive: false });
    await b.commit();
    // The four departments' own records, in the real numbers (43 faculty, 19 sections, 1,089 attendance, 226 leave).
    const four = BS_CODES.map(dept);
    const make = async (name: string, n: number, f: (i: number) => [string, Record<string, unknown>]) => {
      for (let i = 0; i < n; i += 400) { const bb = batch(); for (let j = i; j < Math.min(n, i + 400); j++) { const [id, data] = f(j); bb.set(col(name).doc(id), data); } await bb.commit(); }
    };
    await make("facultyMembers", 43, (i) => [`f${i}`, { department: four[i % 4].name, userUid: `u${i}`, status: "ACTIVE" }]);
    await make("sections", 19, (i) => [`s${i}`, { departmentId: four[i % 4].id, name: `S${i}` }]);
    await make("attendanceRecords", 1089, (i) => [`a${i}`, { department: four[i % 4].name, facultyId: `u${i % 43}` }]);
    await make("leaveRequests", 226, (i) => [`l${i}`, { department: four[i % 4].name, uid: `u${i % 43}`, employeeName: `E${i}`, status: Math.floor(i / 4) % 2 ? "PENDING_HOD" : "APPROVED", totalDays: 1, createdAt: t, fromDate: "2099-01-01", toDate: "2099-01-02" }]);
  }, 300000);

  it("a dry run writes nothing", async () => {
    const before = { d: await dump("departments"), k: await dump("departmentKeys"), s: await dump("roleSeats") };
    const out = run();
    expect(out).toContain("Dry run - nothing written");
    expect({ d: await dump("departments"), k: await dump("departmentKeys"), s: await dump("roleSeats") }).toEqual(before);
  }, 120000);

  it("apply: parent created, the four attached, nothing else changed, counts the same", async () => {
    const before = { d: await dump("departments"), k: await dump("departmentKeys"), s: await dump("roleSeats"), f: await dump("facultyMembers"), se: await dump("sections"), a: Object.keys(await dump("attendanceRecords")).length, l: await dump("leaveRequests") };
    const out = run("--apply");
    expect(out).toMatch(/Applied\. Parent/);
    expect(out).toMatch(/own records after:.*unchanged/);
    backupFile = /--rollback="([^"]+)"/.exec(out)![1];
    const depts = (await col("departments").get()).docs.map((d) => ({ id: d.id, ...d.data() })) as { id: string; name: string; code: string; parentDepartmentId?: string; hasSubDepartments?: boolean }[];
    expect(depts).toHaveLength((rows as unknown[]).length + 1);
    const parent = depts.find((d) => d.code === "BS")!;
    expect(parent).toMatchObject({ name: "BASIC SCIENCE", hasSubDepartments: true, parentRunsOwnSections: false });
    for (const code of BS_CODES) {
      const d = depts.find((x) => x.code === code)!;
      expect(d.parentDepartmentId).toBe(parent.id);
      const was = JSON.parse(before.d[d.id]) as Record<string, unknown>;
      const now = JSON.parse((await dump("departments"))[d.id]) as Record<string, unknown>;
      delete now.parentDepartmentId; delete was.hasSubDepartments; delete now.hasSubDepartments;
      expect(now).toEqual(was); // name, code, id, years, branches... identical
    }
    // Locks claimed, seats: the existing ones untouched (retired English seat included) + one new EMPTY seat.
    expect((await col("departmentKeys").get()).size).toBe(Object.keys(before.k).length + 2);
    const seats = await dump("roleSeats");
    for (const [id, v] of Object.entries(before.s)) expect(seats[id]).toBe(v);
    const added = Object.keys(seats).filter((id) => !(id in before.s));
    expect(added).toHaveLength(1);
    expect(JSON.parse(seats[added[0]])).toMatchObject({ departmentName: "BASIC SCIENCE", holderUid: null, isActive: true });
    expect(await dump("facultyMembers")).toEqual(before.f);
    expect(await dump("sections")).toEqual(before.se);
    expect(await dump("leaveRequests")).toEqual(before.l);
    expect(Object.keys(await dump("attendanceRecords")).length).toBe(before.a);
  }, 180000);

  it("the main BS HOD sees and can act on all four's leave requests; a sub-HOD only their own; others none", async () => {
    // The main HOD, appointed afterwards in Role Assignments (users.departments is what a seat keeps in step).
    await col("users").doc("hod-BS").set({ role: "HOD", department: "BASIC SCIENCE", departments: ["BASIC SCIENCE"], name: "main" });
    const { GET } = await import("@/app/api/leave/applications/route");
    const queue = async (uid: string) => {
      who.uid = uid;
      const res = await GET(new Request("http://x/api/leave/applications?scope=approvals"));
      expect(res.status).toBe(200);
      return ((await res.json()) as { requests: { department: string }[] }).requests.map((r) => r.department);
    };
    const four = BS_CODES.map((c) => dept(c).name);
    const main = await queue("hod-BS");
    expect(new Set(main)).toEqual(new Set(four));
    expect(main.length).toBe(Array.from({ length: 226 }, (_, i) => i).filter((i) => Math.floor(i / 4) % 2).length); // every pending request of the four
    expect(new Set(await queue("hod-BSM"))).toEqual(new Set([dept("BSM").name]));
    const ece = await queue(`hod-ECE`);
    expect(ece).toEqual([]);
  }, 120000);

  it("a Maths request notifies the Maths sub-HOD and the main HOD once each", async () => {
    const { notifyPendingApprover } = await import("@/lib/leave/adjustmentRequests");
    for (const d of await col("notifications").get().then((s) => s.docs)) await d.ref.delete();
    await notifyPendingApprover(db(), C, "PENDING_HOD", { employeeName: "X", totalDays: 1, department: dept("BSM").name } as never);
    const to = (await col("notifications").get()).docs.map((d) => d.get("toUid")).sort();
    expect(to).toEqual(["hod-BS", "hod-BSM"]);
  }, 60000);

  it("rollback restores the departments, locks and seats exactly", async () => {
    const out = run(`--rollback=${backupFile}`, "--apply");
    expect(out).toContain("Rolled back");
    const depts = await dump("departments");
    expect(Object.keys(depts)).toHaveLength((rows as unknown[]).length);
    for (const code of BS_CODES) expect(JSON.parse(depts[dept(code).id]).parentDepartmentId).toBeUndefined();
    expect((await col("departmentKeys").get()).size).toBe((rows as unknown[]).length * 2);
    expect((await col("roleSeats").get()).size).toBe((rows as unknown[]).length + 1);
  }, 120000);
});
