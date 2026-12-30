import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeAuth, fakeFs } from "@/lib/testing/fakeFirestore.testutil";

const h = vi.hoisted(() => ({ auth: null as unknown as FakeAuth }));
vi.mock("@/lib/firebase/authRest", () => ({
  createFirebaseUser: async (email: string, password: string, displayName: string) =>
    (await h.auth.createUser({ email, password, displayName })).uid,
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminAuth: async () => h.auth }));

import { provisionHireFromOffer } from "./staffHireProvisioning";

const seed = (phone = "9999999999") => ({
  "colleges/c1/offerLetters/o1": { candidateId: "cand1", designation: "Lab Assistant", department: "CSE", status: "ACCEPTED", positionCategory: "SUPPORTING_STAFF" },
  "colleges/c1/candidates/cand1": { name: "RAVI KUMAR", email: "ravi@example.com", phone },
  "colleges/c1/designations/d1": { name: "Lab Assistant", category: "TECHNICAL", isActive: true },
});
const creds = { collegeEmail: "ravi@vit.edu", password: "password1" };
const docsIn = (db: ReturnType<typeof fakeFs>["db"], col: string) =>
  [...db.docs.entries()].filter(([p]) => new RegExp(`^colleges/c1/${col}/[^/]+$`).test(p)).map(([, d]) => d);

beforeEach(() => { h.auth = new FakeAuth(); });

describe("hiring a supporting staff member", () => {
  it("creates a staff record and staff login, never a faculty record", async () => {
    const { db, firestore } = fakeFs(seed());
    const res = await provisionHireFromOffer(firestore, "c1", "o1", "SUPPORTING_STAFF", creds);
    expect(res.status).toBe("created");
    expect(docsIn(db, "facultyMembers")).toHaveLength(0);
    const [staff] = docsIn(db, "supportingStaff");
    expect(staff).toMatchObject({ staffCategory: "TECHNICAL", staffGroup: "DEPT", mobileNo: "9999999999", department: "CSE" });
    expect(db.get(`systemUsers/${staff.userUid as string}`)).toMatchObject({ role: "COLLEGE_STAFF" });
    expect(db.get("staffMobileKeys/9999999999")).toMatchObject({ collegeId: "c1" });
  });

  it("is idempotent", async () => {
    const { firestore } = fakeFs(seed());
    await provisionHireFromOffer(firestore, "c1", "o1", "SUPPORTING_STAFF", creds);
    const again = await provisionHireFromOffer(firestore, "c1", "o1", "SUPPORTING_STAFF", creds);
    expect(again.status).toBe("already_exists");
  });

  it("refuses a Mobile No that cannot be a staff sign-in, leaving no login", async () => {
    const { firestore } = fakeFs(seed("1234567890"));
    const res = await provisionHireFromOffer(firestore, "c1", "o1", "SUPPORTING_STAFF", creds);
    expect(res.status).toBe("invalid_mobile");
    expect(h.auth.users.size).toBe(0);
  });
});
