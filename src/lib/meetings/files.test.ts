import { describe, expect, it } from "vitest";
import { cleanFileName, detectActionFileKind } from "./files";

const bytes = (...b: number[]) => new Uint8Array([...b, 0x20, 0x20, 0x20, 0x20, 0x20]);
const text = (s: string) => new TextEncoder().encode(s);

describe("action item files: the bytes decide the type", () => {
  it("accepts PDF, images, Office (old and new) and text", () => {
    expect(detectActionFileKind(bytes(0x25, 0x50, 0x44, 0x46), "work.pdf")).toBe("pdf");
    expect(detectActionFileKind(bytes(0x89, 0x50, 0x4e, 0x47), "photo.png")).toBe("png");
    expect(detectActionFileKind(bytes(0xff, 0xd8, 0xff), "scan.JPG")).toBe("jpg");
    expect(detectActionFileKind(bytes(0x50, 0x4b, 0x03, 0x04), "marks.xlsx")).toBe("xlsx");
    expect(detectActionFileKind(bytes(0x50, 0x4b, 0x03, 0x04), "Report.DOCX")).toBe("docx");
    expect(detectActionFileKind(bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1), "old.xls")).toBe("xls");
    expect(detectActionFileKind(text("Regd. No,Name\n1,A"), "list.csv")).toBe("csv");
    expect(detectActionFileKind(text("notes"), "notes.txt")).toBe("txt");
  });
  it("refuses a renamed or unknown file", () => {
    expect(detectActionFileKind(bytes(0x50, 0x4b, 0x03, 0x04), "archive.zip")).toBeNull(); // a zip that is not Office
    expect(detectActionFileKind(bytes(0x4d, 0x5a), "tool.pdf")).toBeNull(); // an exe named .pdf
    expect(detectActionFileKind(new Uint8Array([0x61, 0x00, 0x62]), "fake.txt")).toBeNull(); // binary named .txt
    expect(detectActionFileKind(text("hello"), "page.html")).toBeNull();
  });
  it("keeps only a safe display name", () => {
    expect(cleanFileName("C:\\Users\\me\\Final \"Report\".pdf", "pdf")).toBe("Final Report.pdf");
    expect(cleanFileName("", "xlsx")).toBe("file.xlsx");
  });
});
