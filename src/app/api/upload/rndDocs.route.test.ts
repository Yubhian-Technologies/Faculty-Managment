import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// R4 - ROUTE LEVEL, all eight Research & Innovation document uploads. The file's BYTES decide what it is; the stored
// Content-Type comes from them, never from the browser's claim; mismatched, malformed and oversized files are refused with a
// 400 and nothing is stored; the role guard still decides who may upload. Storage is an in-memory mock - nothing real is touched.

const h = vi.hoisted(() => ({
  denied: false,
  saved: [] as { path: string; size: number; contentType: string; token: string }[],
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => {
    if (h.denied) throw new Error("UNAUTHORIZED");
    return { uid: "u1", collegeId: "c1", role: "PANEL_MEMBER" };
  },
}));
vi.mock("@/lib/firebase/admin", () => ({
  getAdminStorage: () => ({
    bucket: () => ({
      name: "test-bucket",
      file: (path: string) => ({
        save: async (buf: Buffer, o: { metadata: { contentType: string; metadata: { firebaseStorageDownloadTokens: string } } }) => {
          h.saved.push({ path, size: buf.byteLength, contentType: o.metadata.contentType, token: o.metadata.metadata.firebaseStorageDownloadTokens });
        },
      }),
    }),
  }),
}));

import { POST as consultancy } from "./consultancy-doc/route";
import { POST as hackathon } from "./hackathon-doc/route";
import { POST as innovation } from "./innovation-doc/route";
import { POST as ipr } from "./ipr-doc/route";
import { POST as phd } from "./phd-doc/route";
import { POST as service } from "./research-service-doc/route";
import { POST as seed } from "./seed-funding-doc/route";
import { POST as sponsored } from "./sponsored-project-doc/route";

const ROUTES: { slug: string; folder: string; kind: string; post: (r: Request) => Promise<Response> }[] = [
  { slug: "consultancy-doc", folder: "consultancy-docs", kind: "completion-report", post: consultancy },
  { slug: "hackathon-doc", folder: "hackathon-docs", kind: "brochure", post: hackathon },
  { slug: "innovation-doc", folder: "innovation-docs", kind: "yukti-screenshot", post: innovation },
  { slug: "ipr-doc", folder: "ipr-docs", kind: "granted-proof", post: ipr },
  { slug: "phd-doc", folder: "phd-docs", kind: "allotment-order", post: phd },
  { slug: "research-service-doc", folder: "research-service-docs", kind: "schedule", post: service },
  { slug: "seed-funding-doc", folder: "seed-funding-docs", kind: "paper", post: seed },
  { slug: "sponsored-project-doc", folder: "sponsored-project-docs", kind: "progress-report", post: sponsored },
];

// ---- genuine small files
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\nstartxref\n0\n%%EOF\n", "latin1");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const JPG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]),
  Buffer.alloc(40, 0x11), Buffer.from([0xff, 0xd9]),
]);
const HTML = Buffer.from("<html><script>alert(document.cookie)</script></html>");

function upload(post: (r: Request) => Promise<Response>, bytes: Buffer, name: string, type: string, extra: Record<string, string> = {}, headers: Record<string, string> = {}) {
  const fd = new FormData();
  fd.append("file", new File([new Uint8Array(bytes)], name, { type }));
  for (const [k, v] of Object.entries(extra)) fd.append(k, v);
  return post(new Request("http://test/api/upload/x", { method: "POST", body: fd, headers }));
}
const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

beforeEach(() => { h.denied = false; h.saved = []; });

describe.each(ROUTES)("POST /api/upload/$slug", ({ folder, kind, post }) => {
  describe("genuine files are accepted and stored with the server-proven type", () => {
    it.each([
      ["PDF", PDF, "report.pdf", "application/pdf", "pdf", "application/pdf"],
      ["PNG", PNG, "scan.png", "image/png", "png", "image/png"],
      ["JPEG (.jpg)", JPG, "photo.jpg", "image/jpeg", "jpg", "image/jpeg"],
      ["JPEG (.JPEG, image/jpg)", JPG, "PHOTO.JPEG", "image/jpg", "jpg", "image/jpeg"],
      ["PDF with no type and no extension", PDF, "scan", "", "pdf", "application/pdf"],
      ["PNG sent as octet-stream", PNG, "scan.png", "application/octet-stream", "png", "image/png"],
    ])("%s", async (_n, bytes, name, type, ext, contentType) => {
      const res = await upload(post, bytes, name, type, { kind });
      expect(res.status).toBe(200);
      const { url } = (await res.json()) as { url: string };
      expect(h.saved).toHaveLength(1);
      expect(h.saved[0].path).toMatch(new RegExp(`^${folder}/c1/u1/${kind}/[0-9a-f-]{36}\\.${ext}$`));
      expect(h.saved[0].contentType).toBe(contentType);
      expect(h.saved[0].size).toBe(bytes.byteLength);
      expect(url).toContain(`/b/test-bucket/o/${encodeURIComponent(h.saved[0].path)}?alt=media&token=${h.saved[0].token}`);
    });

    it("an unknown kind goes to the 'other' subfolder (still under the uploader's own uid)", async () => {
      expect((await upload(post, PDF, "a.pdf", "application/pdf", { kind: "../../etc" })).status).toBe(200);
      expect(h.saved[0].path).toMatch(new RegExp(`^${folder}/c1/u1/other/`));
    });
  });

  describe("spoofed MIME types and mismatched extensions are refused, nothing is stored", () => {
    it.each([
      ["HTML named .pdf claiming application/pdf", HTML, "x.pdf", "application/pdf"],
      ["HTML named .png claiming image/png", HTML, "x.png", "image/png"],
      ["HTML as text/html", HTML, "x.html", "text/html"],
      ["a script named .jpg", Buffer.from("#!/bin/sh\nrm -rf /\n"), "x.jpg", "image/jpeg"],
      ["SVG (script-capable) claiming image/png", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'), "x.png", "image/png"],
      ["a PDF claiming image/png", PDF, "x.png", "image/png"],
      ["a PNG named .pdf", PNG, "x.pdf", "application/pdf"],
      ["a PNG named .pdf with an empty type", PNG, "x.pdf", ""],
      ["a JPEG named .png", JPG, "x.png", "image/jpeg"],
      ["a genuine PDF claiming text/html (never stored as text/html)", PDF, "x.pdf", "text/html"],
      ["a genuine PDF named .html", PDF, "x.html", "application/pdf"],
      ["a genuine PDF named .docx", PDF, "x.docx", "application/pdf"],
      ["a genuine PNG claiming a Word type", PNG, "x.png", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
      ["an executable named .pdf", Buffer.from("MZ\x90\x00\x03\x00\x00\x00", "latin1"), "x.pdf", "application/pdf"],
    ])("%s", async (_n, bytes, name, type) => {
      const res = await upload(post, bytes, name, type, { kind });
      expect(res.status).toBe(400);
      expect(await errorOf(res)).toMatch(/PDF, PNG or JPEG|does not match/);
      expect(h.saved).toEqual([]);
    });

    it("a file whose bytes are not an allowed format is refused even with no claims at all", async () => {
      const res = await upload(post, HTML, "noextension", "");
      expect(res.status).toBe(400);
      expect(h.saved).toEqual([]);
    });
  });

  describe("malformed files are refused safely", () => {
    it.each([
      ["a PDF cut short (no %%EOF)", PDF.subarray(0, 40), "x.pdf", "application/pdf"],
      ["only the PDF header", Buffer.from("%PDF-1.4"), "x.pdf", "application/pdf"],
      ["a PNG cut short (no IEND)", PNG.subarray(0, 40), "x.png", "image/png"],
      ["a PNG with a zero width", Buffer.concat([PNG.subarray(0, 16), Buffer.alloc(4), PNG.subarray(20)]), "x.png", "image/png"],
      ["only the PNG signature", PNG.subarray(0, 8), "x.png", "image/png"],
      ["a JPEG cut short (no end marker)", JPG.subarray(0, JPG.length - 2), "x.jpg", "image/jpeg"],
      ["only the JPEG start", Buffer.from([0xff, 0xd8, 0xff]), "x.jpg", "image/jpeg"],
    ])("%s", async (_n, bytes, name, type) => {
      const res = await upload(post, bytes, name, type);
      expect(res.status).toBe(400);
      expect(await errorOf(res)).toMatch(/damaged|PDF, PNG or JPEG/);
      expect(h.saved).toEqual([]);
    });

    it("an empty file", async () => {
      const res = await upload(post, Buffer.alloc(0), "x.pdf", "application/pdf");
      expect(res.status).toBe(400);
      expect(await errorOf(res)).toMatch(/empty/);
      expect(h.saved).toEqual([]);
    });

    it("no file part at all", async () => {
      const res = await post(new Request("http://test/x", { method: "POST", body: new FormData() }));
      expect(res.status).toBe(400);
      expect(await errorOf(res)).toBe("Select a file to upload.");
    });

    it("a 'file' that is plain text, not a file", async () => {
      const fd = new FormData();
      fd.append("file", "just text");
      const res = await post(new Request("http://test/x", { method: "POST", body: fd }));
      expect(res.status).toBe(400);
    });

    it("a body that is not multipart is a 400, not a server error", async () => {
      const res = await post(new Request("http://test/x", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
      expect(res.status).toBe(400);
      expect(h.saved).toEqual([]);
    });
  });

  describe("size limit (10 MB)", () => {
    const big = (extra: number) => {
      const head = PDF.subarray(0, PDF.length - 6), tail = Buffer.from("\n%%EOF\n");
      return Buffer.concat([head, Buffer.alloc(10 * 1024 * 1024 + extra - head.length - tail.length, 0x20), tail]);
    };
    it("a file over 10 MB is refused", async () => {
      const res = await upload(post, big(10), "x.pdf", "application/pdf");
      expect(res.status).toBe(400);
      expect(await errorOf(res)).toBe("The file is larger than 10 MB. Upload a smaller file.");
      expect(h.saved).toEqual([]);
    });
    it("a file of exactly 10 MB is accepted", async () => {
      const b = big(0);
      expect(b.byteLength).toBe(10 * 1024 * 1024);
      expect((await upload(post, b, "x.pdf", "application/pdf")).status).toBe(200);
      expect(h.saved[0].size).toBe(10 * 1024 * 1024);
    });
    it("a request that declares a huge Content-Length is refused before it is read", async () => {
      const res = await upload(post, PDF, "x.pdf", "application/pdf", {}, { "content-length": String(50 * 1024 * 1024) });
      expect(res.status).toBe(400);
      expect(h.saved).toEqual([]);
    });
  });

  describe("permissions are unchanged", () => {
    it("an unauthorized request gets 401 and stores nothing - even for a perfectly valid file", async () => {
      h.denied = true;
      const res = await upload(post, PDF, "x.pdf", "application/pdf");
      expect(res.status).toBe(401);
      expect(await errorOf(res)).toBe("You do not have access, or your session has expired. Sign in again to continue.");
      expect(h.saved).toEqual([]);
    });
  });
});

describe("inventory: the eight routes keep their own role guard and use the shared handler", () => {
  it.each(ROUTES.map((r) => r.slug))("%s", (slug) => {
    const src = readFileSync(join(__dirname, slug, "route.ts"), "utf8");
    expect(src).toContain("requireCollegeMember(...PUBLICATION_ELIGIBLE_ROLES)");
    expect(src).toContain("handleRndDocUpload(");
    // no local MIME table, no use of the client-claimed type, no direct storage write
    expect(src).not.toMatch(/file\.type|MIME_TO_EXT|\.save\(/);
  });
});
