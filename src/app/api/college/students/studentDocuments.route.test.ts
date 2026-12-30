import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// M5 / M6 of the students audit: a document record only ever names the student's own file, deleting one is checked and
// removes the file, and uploads are judged by their bytes.

const h = vi.hoisted(() => ({
  db: null as unknown as import("@/lib/testing/fakeFirestore.testutil").FakeFirestore,
  deleted: [] as string[], saved: [] as { path: string; contentType: string }[],
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => ({ collegeId: "c1", uid: "o1", role: "COLLEGE_OFFICE", email: "o@x.in" }),
  requireRole: async () => ({ collegeId: "c1", uid: "o1", role: "COLLEGE_OFFICE" }),
}));
vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: () => h.db,
  getAdminStorage: () => ({ bucket: () => ({
    name: "p.appspot.com",
    file: (path: string) => ({
      delete: async () => { h.deleted.push(path); },
      save: async (_b: Buffer, o: { metadata: { contentType: string } }) => { h.saved.push({ path, contentType: o.metadata.contentType }); },
    }),
  }) }),
}));
vi.mock("@/lib/notify", () => ({ notify: async () => {} }));

import { POST as createDocument } from "./[id]/documents/route";
import { DELETE as deleteDocument } from "./[id]/documents/[docId]/route";
import { POST as uploadDocument } from "@/app/api/upload/student-document/route";
import { POST as uploadPhoto } from "@/app/api/upload/profile-photo/route";

const C = "colleges/c1";
const link = (path: string) => `https://firebasestorage.googleapis.com/v0/b/p.appspot.com/o/${encodeURIComponent(path)}?alt=media&token=t`;
const create = (fileUrl: string) => createDocument(
  new Request("http://x", { method: "POST", body: JSON.stringify({ documentType: "OTHER", customTypeLabel: "X", fileName: "a.pdf", fileUrl }) }),
  { params: Promise.resolve({ id: "s1" }) });
const remove = (studentId: string) => deleteDocument(new Request("http://x", { method: "DELETE" }), { params: Promise.resolve({ id: studentId, docId: "d1" }) });
const upload = (route: (r: Request) => Promise<Response>, bytes: Buffer | string, name: string, type: string, studentId = "s1") => {
  const form = new FormData();
  form.set("file", new File([bytes as BlobPart], name, { type }));
  form.set("studentId", studentId);
  return route(new Request("http://x", { method: "POST", body: form }));
};
const PDF = `%PDF-1.7\n${" ".repeat(40)}\n%%EOF`;

beforeEach(() => {
  process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET = "p.appspot.com";
  h.deleted = []; h.saved = [];
  h.db = new FakeFirestore({
    [`${C}/students/s1`]: { name: "S" },
    [`${C}/studentDocuments/d1`]: { studentId: "s1", fileName: "a.pdf", fileUrl: link("student-documents/s1/a.pdf") },
  });
});

describe("student documents", () => {
  it("refuses a link that is not this student's own upload", async () => {
    for (const url of [link("student-documents/s2/a.pdf"), "https://evil.example/a.pdf"]) expect((await create(url)).status).toBe(400);
    expect((await create(link("student-documents/s1/b.pdf"))).status).toBe(200);
  });
  it("deletes only through the owning student, and takes the file with it", async () => {
    expect((await remove("s2")).status).toBe(404);
    expect(h.deleted).toEqual([]);
    expect((await remove("s1")).status).toBe(200);
    expect(h.deleted).toEqual(["student-documents/s1/a.pdf"]);
  });
  it("keeps a file another record still uses", async () => {
    h.db.docs.set(`${C}/studentDocuments/d2`, { studentId: "s1", fileUrl: link("student-documents/s1/a.pdf") });
    await remove("s1");
    expect(h.deleted).toEqual([]);
  });
});

describe("uploads are judged by their bytes", () => {
  it("refuses a web page named as a PDF, and an unknown student", async () => {
    expect((await upload(uploadDocument, "<html></html>", "a.pdf", "application/pdf")).status).toBe(400);
    expect((await upload(uploadDocument, PDF, "a.pdf", "application/pdf", "nobody")).status).toBe(404);
    expect(h.saved).toEqual([]);
    expect((await upload(uploadDocument, PDF, "a.pdf", "application/pdf")).status).toBe(200);
    expect(h.saved[0].contentType).toBe("application/pdf");
  });
  it("re-makes a photo and refuses what is not one", async () => {
    expect((await upload(uploadPhoto, "<svg/>", "a.png", "image/png")).status).toBe(400);
    const png = await sharp({ create: { width: 4, height: 4, channels: 4, background: "#0000" } }).png().toBuffer();
    expect((await upload(uploadPhoto, png, "a.png", "image/png")).status).toBe(200);
    expect(h.saved).toEqual([{ path: expect.stringMatching(/^profile-photos\/o1_\d+\.png$/), contentType: "image/png" }]);
  });
});
