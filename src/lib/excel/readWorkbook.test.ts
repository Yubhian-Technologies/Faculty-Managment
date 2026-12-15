import ExcelJS from "exceljs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { loadWorkbook, readSheet } from "./readWorkbook";

// A workbook with an Excel table whose link exceljs cannot follow (the way openpyxl writes it: an absolute target).
async function brokenTableWorkbook(): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("All Activities");
  ws.addTable({ name: "Activities", ref: "A1", headerRow: true, columns: [{ name: "Semester" }, { name: "Description" }], rows: [["I Semester", "Dasara Holidays"], ["II Semester", "End Examinations"]] });
  const zip = await JSZip.loadAsync(await wb.xlsx.writeBuffer());
  for (const name of Object.keys(zip.files)) {
    if (!name.endsWith(".rels") || !name.includes("worksheets/_rels")) continue;
    const xml = await zip.file(name)!.async("string");
    zip.file(name, xml.replace(/Target="\.\.\/tables\//g, 'Target="/xl/tables/'));
  }
  const out = await zip.generateAsync({ type: "uint8array" });
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}

describe("loadWorkbook", () => {
  it("reads an ordinary workbook as before", async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("A").addRow(["x", "y"]);
    const buf = await wb.xlsx.writeBuffer();
    const read = await loadWorkbook(buf as ArrayBuffer);
    expect(readSheet(read.worksheets[0]).rows).toEqual([["x", "y"]]);
  });

  it("still reads the cells of a workbook whose table link is broken", async () => {
    const broken = await brokenTableWorkbook();
    await expect(new ExcelJS.Workbook().xlsx.load(broken)).rejects.toThrow(); // exceljs alone cannot open it
    const read = await loadWorkbook(broken);
    expect(readSheet(read.worksheets[0]).rows).toEqual([["Semester", "Description"], ["I Semester", "Dasara Holidays"], ["II Semester", "End Examinations"]]);
  });
});
