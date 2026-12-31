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

import { resetRateLimits } from "@/lib/security/rateLimit";
import { POST } from "./route";

const upload = (bytes: number[], name = "certificate.pdf") => {
  const form = new FormData();
  form.set("file", new File([new Uint8Array(bytes)], name));
  return new Request("http://x/api/upload/student-permission-proof", { method: "POST", body: form });
};
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34];

beforeEach(() => { h.saved = []; resetRateLimits(); vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("POST /api/upload/student-permission-proof", () => {
  it("saves under the uploader's own folder with no download token, so the link alone opens nothing", async () => {
    const res = await POST(upload(PDF));
    expect(res.status).toBe(200);
    expect(h.saved[0].path).toMatch(/^student-permission-proofs\/c1\/u1\/.+\.pdf$/);
    expect((await res.json()).url).not.toContain("token=");
    expect(h.saved[0].options.metadata).toEqual({ cacheControl: "private, no-store", contentType: "application/pdf" });
  });

  it("still refuses a file whose bytes are not a PDF, PNG or JPEG", async () => {
    const res = await POST(upload([0x4d, 0x5a, 0x90, 0x00], "virus.pdf"));
    expect(res.status).toBe(400);
    expect(h.saved).toHaveLength(0);
  });

  it("refuses a file over 4 MB", async () => {
    const res = await POST(upload([...PDF, ...new Array<number>(4 * 1024 * 1024).fill(0)]));
    expect(res.status).toBe(400);
    expect(h.saved).toHaveLength(0);
  });

  it("stops one person after 30 uploads in ten minutes", async () => {
    for (let i = 0; i < 30; i++) expect((await POST(upload(PDF))).status).toBe(200);
    const res = await POST(upload(PDF));
    expect(res.status).toBe(429);
    expect((await res.json()).error).toMatch(/^Unable to upload the file\. Too many uploads/);
    expect(h.saved).toHaveLength(30);
  });
});
