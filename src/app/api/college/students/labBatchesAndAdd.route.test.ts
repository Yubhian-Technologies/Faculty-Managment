import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// GET ?labBatches=1 (HOD Students > Edit suggestions) and the departments read of POST (one per add).

const h = vi.hoisted(() => ({
  db: null as unknown as FakeFirestore,
  session: null as null | { collegeId: string; uid: string; role: string },
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => { if (!h.session) throw new Error("UNAUTHORIZED"); return h.session; },
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db, getAdminAuth: async () => ({}) }));

import { GET, POST } from "./route";

const C = "colleges/c1";
const student = (over: Record<string, unknown>) => ({ status: "REGULAR", year: 2, section: "A", department: "CSE", ...over });
const labels = async (department: string) => {
  const res = await GET(new Request(`http://localhost/api/college/students?labBatches=1&section=A&year=2&department=${department}`));
  return { status: res.status, body: await res.json() as { labBatches?: string[]; students?: unknown[] } };
};

beforeEach(() => {
  h.session = { collegeId: "c1", uid: "hod1", role: "HOD" };
  h.db = new FakeFirestore({
    [`${C}/departments/d1`]: { name: "CSE", hodUid: "hod1", assignedYears: [1, 2, 3, 4] },
    [`${C}/departments/d2`]: { name: "MECH", assignedYears: [1, 2, 3, 4] },
    [`${C}/users/hod1`]: { uid: "hod1", role: "HOD", department: "CSE" },
    [`${C}/students/s1`]: student({ labBatch: "Batch 2" }),
    [`${C}/students/s2`]: student({ labBatch: " Batch 1 " }),
    [`${C}/students/s3`]: student({ labBatch: "Batch 1" }),
    [`${C}/students/s4`]: student({}),
    [`${C}/students/x1`]: student({ labBatch: "Other year", year: 3 }),
    [`${C}/students/x2`]: student({ labBatch: "Mech batch", department: "MECH" }),
  });
});

describe("lab batch suggestions", () => {
  it("returns only that section's labels, sorted, without any student record", async () => {
    const { status, body } = await labels("CSE");
    expect(status).toBe(200);
    expect(body).toEqual({ labBatches: ["Batch 1", "Batch 2"] });
  });

  it("returns nothing for a department that is not the HOD's", async () => {
    expect((await labels("MECH")).body).toEqual({ labBatches: [] });
  });
});

describe("add a student", () => {
  const add = (body: Record<string, unknown>) =>
    POST(new Request("http://localhost/api/college/students", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));

  it("reads the departments once, and still checks the year and stamps the department id", async () => {
    h.session = { collegeId: "c1", uid: "p1", role: "PRINCIPAL" };
    await h.db.doc(`${C}/courses/btech`).set({ name: "B.Tech", departmentId: "d1", durationYears: 4 });
    let reads = 0;
    const collection = h.db.collection.bind(h.db);
    const counting = (ref: ReturnType<typeof collection>): ReturnType<typeof collection> => {
      const doc = ref.doc.bind(ref);
      ref.doc = ((id?: string) => {
        const d = doc(id as string);
        const sub = d.collection.bind(d);
        d.collection = ((name: string) => {
          const c = sub(name);
          if (name === "departments") {
            const get = c.get.bind(c);
            c.get = (() => { reads += 1; return get(); }) as typeof c.get;
          }
          return c;
        }) as typeof d.collection;
        return d;
      }) as typeof ref.doc;
      return ref;
    };
    h.db.collection = ((name: string) => counting(collection(name))) as typeof h.db.collection;

    const res = await add({ name: "New Student", year: 2, department: "CSE", course: "B.Tech", mobileNo: "9876543210" });
    const body = await res.json() as { id?: string; error?: string };
    expect(body.error).toBeUndefined();
    expect(res.status).toBe(201);
    expect(reads).toBe(1);
    const saved = (await collection("colleges").doc("c1").collection("students").doc(body.id!).get()).data();
    expect(saved).toMatchObject({ department: "CSE", departmentId: "d1", courseId: "btech", section: "", year: 2 });
  });
});

describe("sub-department counts", () => {
  type Row = { department?: string; secondaryDepartment?: string };
  const get = async (qs: string) => (await (await GET(new Request(`http://localhost/api/college/students${qs}`))).json()) as {
    students?: Row[]; groups?: { department: string; secondaryDepartment: string; count: number }[];
  };

  it("counts exactly the students the HOD's list holds (a grouped branch's later years stay out)", async () => {
    h.session = { collegeId: "c1", uid: "bshod", role: "HOD" };
    h.db = new FakeFirestore({
      [`${C}/departments/bs`]: { name: "BASIC SCIENCE", hodUid: "bshod", assignedYears: [1], hasSubDepartments: true },
      [`${C}/departments/bse`]: { name: "BS ENGLISH", parentDepartmentId: "bs", managedDepartments: ["CIVIL"], assignedYears: [1] },
      [`${C}/departments/civil`]: { name: "CIVIL", assignedYears: [2, 3, 4] },
      [`${C}/users/bshod`]: { uid: "bshod", role: "HOD", department: "BASIC SCIENCE" },
      [`${C}/students/a`]: student({ department: "CIVIL", year: 1 }),
      [`${C}/students/b`]: student({ department: "CIVIL", year: 2 }),
      [`${C}/students/c`]: student({ department: "BASIC SCIENCE", secondaryDepartment: "CIVIL", year: 1 }),
      [`${C}/students/d`]: student({ department: "BS ENGLISH", secondaryDepartment: "CIVIL", year: 1 }),
      [`${C}/students/e`]: student({ department: "CIVIL", year: 1, status: "DETAINED" }),
    });

    const list = (await get("")).students!;
    const groups = (await get("?departmentCounts=1")).groups!;
    const tally = (rows: { department?: string; secondaryDepartment?: string; count?: number }[]) =>
      rows.reduce<Record<string, number>>((m, r) => {
        const key = `${r.department ?? ""}|${r.secondaryDepartment ?? ""}`;
        m[key] = (m[key] ?? 0) + (r.count ?? 1);
        return m;
      }, {});
    expect(tally(groups)).toEqual(tally(list));
    expect(groups.reduce((n, g) => n + g.count, 0)).toBe(4); // the Year 2 CIVIL student belongs to CIVIL's own HOD
    expect(JSON.stringify(groups)).not.toContain("rollNumber");
  });
});
