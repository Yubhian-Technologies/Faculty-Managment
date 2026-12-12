import ExcelJS from "exceljs";
import JSZip from "jszip";
import type { CellValue } from "exceljs";

// Server-side .xlsx reading shared by the upload routes (real Node exceljs - the browser bundle has
// proven unreliable at reading files). Every cell becomes the plain string the importers expect,
// same convention as CSV text (dates as YYYY-MM-DD).

export const MAX_EXCEL_BYTES = 10 * 1024 * 1024;

export function cellToString(value: CellValue): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((t) => t.text).join("");
    }
    if ("result" in value) return cellToString(value.result as CellValue);
    if ("text" in value) return String(value.text ?? "");
    return "";
  }
  return String(value).trim();
}

/** A sheet's non-blank rows, with each kept row's real (1-based) sheet row number alongside. */
export function readSheet(sheet: ExcelJS.Worksheet): { rows: string[][]; rowNumbers: number[] } {
  const rows: string[][] = [];
  const rowNumbers: number[] = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const cells: string[] = [];
    for (let i = 1; i <= row.cellCount; i++) cells.push(cellToString(row.getCell(i).value));
    if (cells.some((c) => c.trim())) {
      rows.push(cells);
      rowNumbers.push(rowNumber);
    }
  });
  return { rows, rowNumbers };
}

// Some tools (openpyxl-made files, for one) write an Excel "table" whose link exceljs cannot follow, and loading then
// stops with "Cannot read properties of undefined (reading 'name')". The cells are fine; only the table definitions
// are the problem, and nothing here needs them - so on that failure the tables are taken out of the file and it is
// read again. A file that loads normally never goes through this.
export async function withoutTables(buffer: ArrayBuffer): Promise<ArrayBuffer> {
  const zip = await JSZip.loadAsync(buffer);
  for (const name of Object.keys(zip.files)) {
    if (name.startsWith("xl/tables/")) zip.remove(name);
    else if (/^xl\/worksheets\/_rels\/.+\.rels$/.test(name)) {
      const xml = await zip.file(name)!.async("string");
      zip.file(name, xml.replace(/<Relationship\b[^>]*relationships\/table"[^>]*\/>|<Relationship\b[^>]*Type="[^"]*\/table"[^>]*\/>/g, ""));
    } else if (/^xl\/worksheets\/sheet\d+\.xml$/.test(name)) {
      const xml = await zip.file(name)!.async("string");
      if (xml.includes("<tableParts")) zip.file(name, xml.replace(/<tableParts\b[\s\S]*?<\/tableParts>|<tableParts\b[^>]*\/>/g, ""));
    } else if (name === "[Content_Types].xml") {
      const xml = await zip.file(name)!.async("string");
      zip.file(name, xml.replace(/<Override\b[^>]*\/xl\/tables\/[^>]*\/>/g, ""));
    }
  }
  const out = await zip.generateAsync({ type: "uint8array" });
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}

export async function loadWorkbook(buffer: ArrayBuffer): Promise<ExcelJS.Workbook> {
  try {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    return workbook;
  } catch (err) {
    let repaired: ArrayBuffer;
    try { repaired = await withoutTables(buffer); } catch { throw err; }
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(repaired);
    return workbook;
  }
}
