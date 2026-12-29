import { describe, expect, it } from "vitest";
import { announcedKind, extensionOf, validateDocument } from "./documentContent";

const PDF = Buffer.from("%PDF-1.7\n1 0 obj\n<< >>\nendobj\ntrailer\n<< /Root 1 0 R >>\nstartxref\n0\n%%EOF", "latin1");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]), Buffer.alloc(30, 7), Buffer.from([0xff, 0xd9])]);

describe("validateDocument", () => {
  it("names the type from the bytes, whatever the claims", () => {
    expect(validateDocument(PDF)).toMatchObject({ ok: true, kind: "pdf", ext: "pdf", contentType: "application/pdf" });
    expect(validateDocument(PNG)).toMatchObject({ ok: true, kind: "png", contentType: "image/png" });
    expect(validateDocument(JPG)).toMatchObject({ ok: true, kind: "jpg", ext: "jpg", contentType: "image/jpeg" });
  });
  it("tolerates padding after the end of a file, and PDF 2.0 / CRLF line ends", () => {
    expect(validateDocument(Buffer.concat([PDF, Buffer.from("\r\n\r\n\0\0")])).ok).toBe(true);
    expect(validateDocument(Buffer.concat([PNG, Buffer.alloc(16)])).ok).toBe(true);
    expect(validateDocument(Buffer.concat([JPG, Buffer.alloc(16)])).ok).toBe(true);
    expect(validateDocument(Buffer.from(PDF.toString("latin1").replace("1.7", "2.0").replace(/\n/g, "\r\n"), "latin1")).ok).toBe(true);
  });
  it("accepts the common spellings of a genuine file's claims", () => {
    for (const [mime, name] of [["image/jpeg", "a.JPG"], ["image/jpg", "a.jpeg"], ["image/pjpeg", "a.jpe.jpg"], ["application/octet-stream", "a.jpg"], ["", "a"], ["image/jpeg; charset=binary", "A.Jpeg"]] as const)
      expect(validateDocument(JPG, { mime, name }).ok, `${mime} ${name}`).toBe(true);
  });
  it("refuses every claim that names another format, and anything not accepted", () => {
    for (const d of [{ mime: "image/png" }, { name: "a.png" }, { mime: "text/html" }, { name: "a.html" }, { name: "a.svg" }, { name: "a.doc" }, { mime: "image/svg+xml" }])
      expect(validateDocument(PDF, d), JSON.stringify(d)).toMatchObject({ ok: false, code: "MISMATCH" });
  });
  it("refuses bytes that are no accepted format, and empty input", () => {
    expect(validateDocument(Buffer.from("<html></html>"), { mime: "application/pdf", name: "a.pdf" })).toMatchObject({ ok: false, code: "UNSUPPORTED" });
    expect(validateDocument(Buffer.from("GIF89a"), { name: "a.png" })).toMatchObject({ ok: false, code: "UNSUPPORTED" });
    expect(validateDocument(Buffer.alloc(0))).toMatchObject({ ok: false, code: "EMPTY" });
  });
  it("refuses truncated or damaged files", () => {
    expect(validateDocument(PDF.subarray(0, 30))).toMatchObject({ ok: false, code: "DAMAGED" });
    expect(validateDocument(Buffer.from("%PDF-3.0\n" + "x".repeat(60) + "\n%%EOF"))).toMatchObject({ ok: false, code: "DAMAGED" });
    expect(validateDocument(PNG.subarray(0, PNG.length - 12))).toMatchObject({ ok: false, code: "DAMAGED" });
    expect(validateDocument(JPG.subarray(0, JPG.length - 1))).toMatchObject({ ok: false, code: "DAMAGED" });
  });
  it("a PDF with its %%EOF only far from the end is refused", () => {
    expect(validateDocument(Buffer.concat([PDF, Buffer.alloc(5000, 0x41)]))).toMatchObject({ ok: false, code: "DAMAGED" });
  });
});

describe("helpers", () => {
  it("announcedKind reads the first bytes only", () => {
    expect(announcedKind(Buffer.from("%PDF-"))).toBe("pdf");
    expect(announcedKind(Buffer.from("%PDF"))).toBeNull();
    expect(announcedKind(Buffer.from([0xff, 0xd8]))).toBeNull();
  });
  it("extensionOf", () => {
    expect(extensionOf("a.PDF")).toBe("pdf");
    expect(extensionOf("scan")).toBe("");
    expect(extensionOf(".pdf")).toBe("");
    expect(extensionOf("a.")).toBe("");
    expect(extensionOf(undefined)).toBe("");
  });
});
