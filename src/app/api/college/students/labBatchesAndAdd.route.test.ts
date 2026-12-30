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
