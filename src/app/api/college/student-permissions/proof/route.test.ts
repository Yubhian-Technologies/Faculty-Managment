import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// Who may open a proof, and what they are sent to. The decision about WHICH object is proofAccess (tested on its own); this pins
// the route: who gets in, that a short-lived signed link is what comes back, and that errors look the same as everywhere else.

const h = vi.hoisted(() => ({
  db: null as unknown as FakeFirestore,
  session: { uid: "u1", role: "STUDENT", roles: ["STUDENT"], collegeId: "c1", email: "u1@x.com" } as Record<string, unknown>,
  deny: false,
  signed: [] as { bucket: string; object: string; opts: Record<string, unknown> }[],
  signFails: false,
  forRequest: vi.fn(),
  forDraft: vi.fn(),
}));
vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: () => h.db,
  getAdminStorage: () => ({
    bucket: (bucket: string) => ({
      file: (object: string) => ({
        getSignedUrl: async (opts: Record<string, unknown>) => {
          if (h.signFails) throw new Error("no signing permission");
          h.signed.push({ bucket, object, opts });
          return [`https://storage.googleapis.com/${bucket}/${object}?X-Goog-Signature=abc`];
        },
      }),
    }),
  }),
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async (...roles: string[]) => {
    if (h.deny || !roles.includes(h.session.role as string)) throw new Error("UNAUTHORIZED");
    return h.session;
  },
}));
vi.mock("@/lib/studentPermissions/proofAccess", () => ({ proofObjectForRequest: h.forRequest, proofObjectForDraft: h.forDraft }));

import { ApprovalError } from "@/lib/approvals";
import { GET } from "./route";

const as = (role: string) => { h.session = { uid: "u1", role, roles: [role], collegeId: "c1", email: "u1@x.com" }; };
const get = (qs: string) => new Request(`http://x/api/college/student-permissions/proof${qs}`);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET", "");
  h.deny = false; h.signFails = false; h.signed = [];
  h.db = new FakeFirestore({ "colleges/c1/users/u1": { name: "Test User" } });
  h.forRequest.mockResolvedValue({ bucket: "bkt", object: "student-permission-proofs/c1/u1/a.pdf" });
  h.forDraft.mockReturnValue({ bucket: "bkt", object: "student-permission-proofs/c1/u1/a.pdf" });
  as("STUDENT");
});

describe("GET /api/college/student-permissions/proof", () => {
  it("sends the viewer of a request's document to a short-lived signed link, never cached", async () => {
    const res = await GET(get("?id=r1&kind=proof&i=0"));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain("X-Goog-Signature");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(h.forRequest).toHaveBeenCalledWith(h.db, expect.objectContaining({ uid: "u1", collegeId: "c1" }), "r1", "proof", 0);
    const [signed] = h.signed;
    expect(signed).toMatchObject({ bucket: "bkt", object: "student-permission-proofs/c1/u1/a.pdf" });
    expect(signed.opts).toMatchObject({ version: "v4", action: "read" });
    const lifetime = (signed.opts.expires as number) - Date.now();
    expect(lifetime).toBeGreaterThan(0);
    expect(lifetime).toBeLessThanOrEqual(5 * 60_000);
  });

  it("opens a document attached after the event, and the College Office can read them too", async () => {
    as("COLLEGE_OFFICE");
    expect((await GET(get("?id=r1&kind=after&i=2"))).status).toBe(302);
    expect(h.forRequest).toHaveBeenCalledWith(h.db, expect.anything(), "r1", "after", 2);
  });

  it("opens a draft the person uploaded and has not submitted", async () => {
    const res = await GET(get(`?file=${encodeURIComponent("https://firebasestorage.googleapis.com/v0/b/bkt/o/x")}`));
    expect(res.status).toBe(302);
    expect(h.forDraft).toHaveBeenCalledOnce();
    expect(h.forRequest).not.toHaveBeenCalled();
  });

  it("asks which document when none is named", async () => {
    for (const qs of ["", "?id=r1", "?id=r1&kind=other&i=0", "?id=r1&kind=proof&i=x", "?id=r1&kind=proof&i=1.5"]) {
      const res = await GET(get(qs));
      expect(res.status, qs).toBe(400);
    }
    expect(h.signed).toHaveLength(0);
  });

  it("answers 'not found' when the viewer may not see the request, and signs nothing", async () => {
    h.forRequest.mockRejectedValue(new ApprovalError("NOT_FOUND", "Document not found. It may have been deleted.", 404));
    const res = await GET(get("?id=r1&kind=proof&i=0"));
    expect(res.status).toBe(404);
    expect(h.signed).toHaveLength(0);
  });

  it("never signs for a bucket that is not this project's own", async () => {
    vi.stubEnv("NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET", "our-bucket");
    const res = await GET(get("?id=r1&kind=proof&i=0")); // the object lives in "bkt"
    expect(res.status).toBe(404);
    expect(h.signed).toHaveLength(0);
  });

  it("is closed to a login that is not signed in or has no permission role", async () => {
    h.deny = true;
    expect((await GET(get("?id=r1&kind=proof&i=0"))).status).toBe(401);
    h.deny = false; as("ACCOUNTS");
    expect((await GET(get("?id=r1&kind=proof&i=0"))).status).toBe(401);
  });

  it("reports a failure to sign as a generic server error, never the cause", async () => {
    h.signFails = true;
    const res = await GET(get("?id=r1&kind=proof&i=0"));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("signing permission");
  });
});
