import { beforeEach, describe, expect, it, vi } from "vitest";

// What the proof upload saves and returns.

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
  it("saves under the uploader's own folder and returns a link that opens the file", async () => {
    const res = await POST(upload(PDF));
    expect(res.status).toBe(200);
    expect(h.saved[0].path).toMatch(/^student-permission-proofs\/c1\/u1\/.+\.pdf$/);
    expect((await res.json()).url).toContain("token=");
  });

  it("still refuses a file whose bytes are not a PDF, PNG or JPEG", async () => {
    const res = await POST(upload([0x4d, 0x5a, 0x90, 0x00], "virus.pdf"));
    expect(res.status).toBe(400);
    expect(h.saved).toHaveLength(0);
  });
});
