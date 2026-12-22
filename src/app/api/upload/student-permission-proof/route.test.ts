import { beforeEach, describe, expect, it, vi } from "vitest";

// A proof is private from the moment it is saved: no download token, no public caching, and a link that opens nothing on its own.

const h = vi.hoisted(() => ({
  saved: [] as { path: string; options: { metadata: Record<string, unknown> } }[],
  session: { uid: "u1", role: "STUDENT", roles: ["STUDENT"], collegeId: "c1", email: "u1@x.com" } as Record<string, unknown>,
}));
vi.mock("@/lib/firebase/admin", () => ({
  getAdminStorage: () => ({
    bucket: () => ({
      name: "bkt",
      file: (path: string) => ({ save: async (_buf: Buffer, options: { metadata: Record<string, unknown> }) => { h.saved.push({ path, options }); } }),
    }),
  }),
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async (...roles: string[]) => {
    if (!roles.includes(h.session.role as string)) throw new Error("UNAUTHORIZED");
    return h.session;
  },
}));

import { POST } from "./route";

const upload = (bytes: number[], name = "certificate.pdf") => {
  const form = new FormData();
  form.set("file", new File([new Uint8Array(bytes)], name));
  return new Request("http://x/api/upload/student-permission-proof", { method: "POST", body: form });
};
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34];

beforeEach(() => { h.saved = []; vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("POST /api/upload/student-permission-proof", () => {
  it("saves the file private: no download token and no public caching", async () => {
    const res = await POST(upload(PDF));
    expect(res.status).toBe(200);
    const [{ path, options }] = h.saved;
    expect(path).toMatch(/^student-permission-proofs\/c1\/u1\/.+\.pdf$/);
    expect(JSON.stringify(options.metadata)).not.toContain("firebaseStorageDownloadTokens");
    expect(String(options.metadata.cacheControl)).toMatch(/^private/);
    expect(String(options.metadata.cacheControl)).not.toMatch(/public/);
  });

  it("returns a link with no token in it, so the link alone opens nothing", async () => {
    const json = await (await POST(upload(PDF))).json();
    expect(json.url).toMatch(/^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/bkt\/o\/student-permission-proofs%2Fc1%2Fu1%2F/);
    expect(json.url).not.toContain("token=");
  });

  it("still refuses a file whose bytes are not a PDF, PNG or JPEG", async () => {
    const res = await POST(upload([0x4d, 0x5a, 0x90, 0x00], "virus.pdf"));
    expect(res.status).toBe(400);
    expect(h.saved).toHaveLength(0);
  });
});
