import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// A Supporting Staff member (login role COLLEGE_STAFF, Technical or Non-Technical) uploads their own photo from My
// Profile: upload the file, then save the link. The photo has to reach the staff record (what every list reads) and
// both login documents (the header / menu avatar).

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore, uid: "tech", role: "COLLEGE_STAFF", saved: [] as string[] }));
vi.mock("@/lib/auth/verifySession", () => {
  const guard = async (...roles: string[]) => {
    if (!roles.includes(h.role)) throw new Error("UNAUTHORIZED");
    return { uid: h.uid, role: h.role, collegeId: "c1" };
  };
  return { requireRole: guard, requireCollegeMember: guard };
});
vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: () => h.db,
  getAdminStorage: () => ({ bucket: () => ({ name: "b", file: (path: string) => ({ save: async () => { h.saved.push(path); } }) }) }),
}));
vi.mock("@/lib/upload/reencodePhoto", () => ({ reencodePhoto: async (data: Buffer) => ({ data, ext: "jpg", contentType: "image/jpeg" }) }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: async () => true }));

import { POST as upload } from "./route";
import { PATCH as savePhoto } from "../../college/users/me/photo/route";
import { GET as ownRecord } from "../../college/supporting-staff/me/route";

const C = "colleges/c1";
const send = () => {
  const form = new FormData();
  form.append("file", new File([new Uint8Array([1, 2, 3])], "me.jpg", { type: "image/jpeg" }));
  return upload(new Request("http://localhost/x", { method: "POST", body: form }));
};
const save = (photoUrl: string) => savePhoto(new Request("http://localhost/x", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ photoUrl }) }));
const photoAt = (path: string) => (h.db.get(path) as { profilePhotoUrl?: string }).profilePhotoUrl;
const places = (uid: string) => [`${C}/supportingStaff/rec-${uid}`, `${C}/users/${uid}`, `systemUsers/${uid}`];

beforeEach(() => {
  h.uid = "tech";
  h.role = "COLLEGE_STAFF";
  h.saved = [];
  h.db = new FakeFirestore(Object.fromEntries(([["tech", "TECHNICAL"], ["nontech", "NON_TECHNICAL"]] as const).flatMap(([uid, staffCategory]) => [
    [`${C}/supportingStaff/rec-${uid}`, { userUid: uid, staffCategory, legalName: uid.toUpperCase() }],
    [`${C}/users/${uid}`, { name: uid, role: "COLLEGE_STAFF" }],
    [`systemUsers/${uid}`, { role: "COLLEGE_STAFF" }],
  ])));
});

describe.each(["tech", "nontech"])("supporting staff photo (%s)", (uid) => {
  beforeEach(() => { h.uid = uid; });

  it("uploads, and the photo reaches the staff record and both login documents", async () => {
    const res = await send();
    expect(res.status).toBe(200);
    const { url } = (await res.json()) as { url: string };
    expect(h.saved[0]).toMatch(new RegExp(`^profile-photos/${uid}_\\d+\\.jpg$`));
    expect((await save(url)).status).toBe(200);
    for (const path of places(uid)) expect(photoAt(path)).toBe(url);
    expect(((await (await ownRecord()).json()) as { staff: { profilePhotoUrl: string } }).staff.profilePhotoUrl).toBe(url);
  });

  it("removes it from all three", async () => {
    const { url } = (await (await send()).json()) as { url: string };
    await save(url);
    expect((await save("")).status).toBe(200);
    for (const path of places(uid)) expect(photoAt(path)).toBe("");
  });
});

describe("who stays refused", () => {
  it("does not open the upload to other roles", async () => {
    h.role = "STUDENT";
    expect((await send()).status).toBe(401);
    expect(h.saved).toEqual([]);
  });

  it("does not let one staff member save another's photo", async () => {
    const { url } = (await (await send()).json()) as { url: string };
    h.uid = "nontech";
    expect((await save(url)).status).toBe(403);
    expect(photoAt(`${C}/supportingStaff/rec-nontech`)).toBeUndefined();
  });
});
