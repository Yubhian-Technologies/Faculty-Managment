import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeAuth, FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { defaultHidden, type HiddenByColumn } from "@/lib/students/visibility";

// Student Data Visibility end to end on real routes: nothing changes until the Principal saves; after that the saved
// choice is what each role is sent, and a hidden detail can't be written by that role.

const h = vi.hoisted(() => ({
  db: null as unknown as FakeFirestore,
  auth: null as unknown as FakeAuth,
  session: null as null | { collegeId: string; uid: string; role: string },
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async (...roles: string[]) => {
    if (!h.session || (roles.length && !roles.includes(h.session.role))) throw new Error("UNAUTHORIZED");
    return h.session;
  },
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db, getAdminAuth: async () => h.auth }));
vi.mock("@/lib/mentoring/access", () => ({
  authorizeMentoringStudent: async (_db: unknown, _s: unknown, id: string) => ({ ok: true, via: "MENTOR", student: { ...h.db.docs.get(`colleges/c1/students/${id}`), id } }),
  isManagingHod: async () => false,
}));

import { GET, PUT } from "./route";
import { GET as studentGET } from "../../students/[id]/route";
import { PATCH as parentPATCH, GET as parentGET } from "../../mentoring/parent-details/[id]/route";

const C = "colleges/c1";
const params = { params: Promise.resolve({ id: "s1" }) };
const as = (role: string) => { h.session = { collegeId: "c1", uid: `u-${role}`, role }; };
const put = (hidden: unknown) => PUT(new Request("http://localhost/x", { method: "PUT", body: JSON.stringify({ hidden }) }));
const student = async () => (await studentGET(new Request("http://localhost/x"), params)).json();
const choose = (patch: Partial<HiddenByColumn>) => ({ ...defaultHidden(), ...patch });

beforeEach(() => {
  h.auth = new FakeAuth();
  h.db = new FakeFirestore({
    [`${C}/users/u-PRINCIPAL`]: { name: "Principal" },
    [`${C}/students/s1`]: { name: "ANIL", rollNumber: "R1", department: "CSE", year: 2, aadharNo: "123412341234", fatherName: "RAO", fatherContactNo: "9876543210" },
  });
});

describe("Student Data Visibility", () => {
  it("changes nothing until the Principal saves", async () => {
    as("PRINCIPAL");
    expect((await (await GET()).json()).saved).toBe(false);
    for (const role of ["PRINCIPAL", "COLLEGE_OFFICE"]) {
      as(role);
      expect((await student()).student.aadharNo).toBe("123412341234");
    }
  });

  it("lets only the Principal save, and records who changed it", async () => {
    for (const role of ["VICE_PRINCIPAL", "HOD", "COLLEGE_OFFICE"]) {
      as(role);
      expect((await put(defaultHidden())).status).toBe(401);
    }
    as("PRINCIPAL");
    expect((await put({ HOD: [] })).status).toBe(400);
    expect((await put(defaultHidden())).status).toBe(200);
    expect([...h.db.docs.entries()].some(([p, d]) => p.startsWith(`${C}/auditLogs/`) && d.action === "STUDENT_DATA_VISIBILITY_CHANGED")).toBe(true);
    as("VICE_PRINCIPAL");
    const view = await (await GET()).json();
    expect(view).toMatchObject({ saved: true, canEdit: false, updatedByName: "Principal", mine: null });
  });

  it("sends each role only what was chosen for it", async () => {
    as("PRINCIPAL");
    await put(choose({ HOD: ["aadharNo", "fatherContactNo", "motherContactNo", "guardianContact"] }));
    as("HOD");
    expect((await (await GET()).json()).mine.sort()).toEqual(["aadharNo", "fatherContactNo", "guardianContact", "motherContactNo"]);
    as("PRINCIPAL");
    expect((await student()).student.aadharNo).toBe("123412341234");
  });

  it("neither shows nor saves a hidden parent detail", async () => {
    as("PRINCIPAL");
    await put(choose({ FACULTY: ["fatherContactNo"] }));
    as("PANEL_MEMBER");
    const shown = await (await parentGET(new Request("http://localhost/x"), params)).json();
    expect(shown.values.fatherName).toBe("RAO");
    expect(shown.values).not.toHaveProperty("fatherContactNo");
    const res = await parentPATCH(new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify({ details: { fatherName: "RAO K", fatherContactNo: "" } }) }), params);
    expect(res.status).toBe(200);
    expect(await res.json()).not.toHaveProperty("values.fatherContactNo");
    expect(h.db.docs.get(`${C}/students/s1`)).toMatchObject({ fatherName: "RAO K", fatherContactNo: "9876543210" });
  });
});
