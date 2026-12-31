import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";

let fake: FakeFirestore;
const expired: { tags: string[]; settingAtThatMoment: unknown }[] = [];
vi.mock("@/lib/cache/sharedCache", () => ({
  sharedCached: async (_k: string, _t: number, load: () => Promise<unknown>) => load(),
  expireSharedTags: (tags: string[]) => { expired.push({ tags, settingAtThatMoment: (fake.docs.get("colleges/c1/settings/displayName")?.data as { surfaces?: unknown } | undefined)?.surfaces }); },
}));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ uid: "p1", role: "PRINCIPAL", collegeId: "c1", email: "p@c.edu" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => asFirestore(fake) }));

import { PUT } from "./route";

const put = (body: unknown) => PUT(new Request("http://x/api/college/settings/display-name", { method: "PUT", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));

beforeEach(() => { fake = new FakeFirestore({ latencyMs: 0 }); expired.length = 0; });

describe("PUT /api/college/settings/display-name expires the display-name list", () => {
  it("after the setting is stored (not before), once, for this college", async () => {
    const res = await put({ surfaces: { publicProfile: true } });
    expect(res.status).toBe(200);
    expect(expired).toHaveLength(1);
    expect(expired[0].tags).toEqual(["facultyNames:c1"]);
    expect(expired[0].settingAtThatMoment).toMatchObject({ publicProfile: true });
  });

  it("not for a refused request", async () => {
    expect((await put({ surfaces: "nope" })).status).toBe(400);
    expect((await put({ surfaces: { notAPlace: true } })).status).toBe(400);
    expect(expired).toEqual([]);
  });

  it("not when the save fails", async () => {
    fake.failWhen = () => true;
    const res = await put({ surfaces: { publicProfile: true } });
    expect(res.status).toBe(500);
    expect(expired).toEqual([]);
  });
});

describe("the other writers expire only after their record is saved (ordering guard)", () => {
  // Each entry: the statement that persists the change, and that the expiry follows it in the file.
  const sites: [string, string][] = [
    ["src/app/api/college/faculty/me/route.ts", "await facultyDoc.ref.update(withLegacyFacultyKeysDeleted(facultyUpdates"],
    ["src/app/api/college/faculty/[id]/route.ts", "await ref.update(withLegacyFacultyKeysDeleted(updates"],
    ["src/app/api/college/faculty/route.ts", "        updatedAt: now,\n      },\n    });"],
    ["src/app/api/college/faculty/link-hod/route.ts", "throw writeErr;\n    }"],
    ["src/app/api/college/faculty/[id]/login/route.ts", "batch.update(ref, { userUid: newUid, updatedAt: now });\n      await batch.commit();"],
    ["src/lib/faculty/changeCollegeEmail.ts", "await batch.commit();\n    // The college email"],
  ];
  it.each(sites)("%s: the expiry is directly after the write", (file, write) => {
    // A Windows checkout has CRLF line endings; the statements searched for are written with "\n".
    const src = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
    const w = src.indexOf(write);
    expect(w, `${file} has the write`).toBeGreaterThan(-1);
    const e = src.indexOf(src.includes("afterFacultyWrite(") ? "afterFacultyWrite(" : "expireDisplayNames(", w); // lib/records/postWrite.ts expires the directory
    expect(e, `${file} expires after the write`).toBeGreaterThan(w);
    // Close to the write (nothing else persisted in between): within the next 500 characters.
    expect(e - w).toBeLessThan(520);
  });

  it("routes that cannot change the directory do not call it (no unnecessary invalidation)", () => {
    for (const f of [
      "src/app/api/college/faculty/import/route.ts", "src/app/api/admin/users/[uid]/route.ts", "src/app/api/college/users/[uid]/route.ts",
      "src/app/api/college/users/me/route.ts", "src/app/api/college/users/route.ts", "src/app/api/college/supporting-staff/route.ts",
      "src/app/api/college/faculty/[id]/college-email/route.ts", "src/app/api/college/faculty/college-email-import/route.ts",
    ]) expect(readFileSync(f, "utf8"), f).not.toMatch(/expireDisplayNames|afterFacultyWrite/);
  });
});
