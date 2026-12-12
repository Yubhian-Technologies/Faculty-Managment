import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => null }));
vi.mock("@/components/shared/CertificateUploadField", () => ({ CertificateUploadField: () => null }));

import ExcelJS from "exceljs";
import { EXPORT_FIELDS, type ExportGroupField } from "@/lib/faculty/csvColumns";
import { buildRow } from "@/lib/faculty/exportFacultyCsv";
import {
  buildFacultyWorkbookModel, renderFacultyWorkbook, sheetNameFor, toCell, visualWidth, FIRST_DATA_ROW, MAIN_SHEET_NAME, type SheetModel,
} from "@/lib/faculty/exportFacultyXlsx";
import type { FacultyMember } from "@/types";

// Made-up person shaped like a real VIT export row (every repeating field the bug report showed crammed into one cell).
const PERSON = {
  id: "f1",
  employeeId: "VIT0001",
  legalName: "TEST FACULTY ONE",
  apaarFacultyId: "012345678901",
  collegeEmail: "one@college.edu",
  designation: "Assistant Professor",
  status: "ACTIVE",
  mobileNo: "9876543210",
  aadharNo: "012345678912",
  joiningDate: "2019-06-14",
  dateOfBirth: "1992-04-01",
  additionalPhoneNumbers: [{ label: "", number: "9876500000" }, { label: "Home", number: "9876511111" }],
  temporaryAddress: "H.No: 1-146, Main Road,\r\nBhimavaram  \n",
  academicProfile: {
    secondaryEducation: { course: "SSC", board: "State Board", institutionName: "Some School", percentageCgpa: "87.6", yearOfPassing: 2007, place: "Town", hallTicketNumber: "0430689" },
    intermediateDiplomaIti: { course: "Intermediate", subject: "M.P.C", board: "BIE", institutionName: "Some College", percentageCgpa: "87.3", yearOfPassing: 2009 },
    academicExperience: [
      { institutionName: "Prev College", place: "City", designation: "Assistant Professor", fromDate: "2015-11-01", toDate: "2019-06-13", joiningSalary: 17000, leavingSalary: 28000, nocObtained: "YES" },
    ],
    fdpsWorkshopsMoocsCertifications: [
      { type: "FDP", participatedOrConducted: "PARTICIPATED", titleOfTheProgram: "Emerging Trends", fromDate: "2026-06-30", toDate: "2026-07-04", duration: 5, nationalInternational: "NATIONAL", modeOfTheProgram: "OFFLINE", remark: "first line\n" },
      { type: "WORKSHOP", participatedOrConducted: "CONDUCTED", titleOfTheProgram: "OBE", fromDate: "2026-09-12", toDate: "2026-09-12", duration: 1, beneficiaries: "FACULTY", totalCount: 100, internalCount: 100, externalCount: 0, numberOfResourcePersons: 2, resourcePersonsDetails: ["Dr. A, Principal", "Dr. B"], coConductingFaculty: [{ order: 2, name: "X", department: "Mech" }, { order: 3, name: "Y", department: "CSE, AI" }] },
    ],
  },
} as unknown as FacultyMember;

const EMPTY = { id: "f2", employeeId: "VIT0002", legalName: "TEST FACULTY TWO", status: "RESIGNED", academicProfile: {} } as unknown as FacultyMember;

const ALL_KEYS = EXPORT_FIELDS.map((f) => f.key);
const group = (key: string) => EXPORT_FIELDS.find((f) => f.key === key) as ExportGroupField;
const sheet = (model: SheetModel[], name: string) => model.find((s) => s.name === name)!;
const col = (s: SheetModel, header: string) => s.headers.indexOf(header);

describe("structured faculty Excel export - model", () => {
  const model = buildFacultyWorkbookModel([PERSON, EMPTY], { f1: "B.Tech Y2-A: Maths; B.Tech Y3-B: Physics" }, ALL_KEYS);
  const main = sheet(model, MAIN_SHEET_NAME);

  it("keeps every field label exactly as the field catalogue names it", () => {
    for (const h of main.headers) expect(EXPORT_FIELDS.some((f) => f.label === h)).toBe(true);
    for (const f of EXPORT_FIELDS.filter((x) => x.kind === "group" && x.key !== "additionalPhones") as ExportGroupField[]) {
      const s = sheet(model, sheetNameFor(f));
      expect(s.headers).toEqual(["Employee ID", "Full Name (as per SSC)", "S.No", ...f.subFieldLabels]);
      expect(s.bands[0].label).toBe(f.label); // the full label is the sheet's title even when the sheet name is shortened
    }
  });

  it("gives every repeating field (except Additional Phone Numbers) its own sheet, Faculty first", () => {
    const groups = EXPORT_FIELDS.filter((f) => f.kind === "group" && f.key !== "additionalPhones");
    expect(model.map((s) => s.name)).toEqual([MAIN_SHEET_NAME, ...groups.map((f) => sheetNameFor(f as ExportGroupField))]);
    for (const s of model) {
      expect(s.name.length).toBeLessThanOrEqual(31);
      expect(s.name).not.toMatch(/[:\\/?*[\]]/);
    }
    expect(sheetNameFor(group("intermediateDiplomaIti"))).toBe("Intermediate - Diploma - ITI");
    expect(sheetNameFor(group("fdpsWorkshopsMoocsCertificationsGroup"))).toBe("FDPs, Workshops, MOOCs & Certs");
  });

  it("types plain values: IDs and phones stay text, dates are dates, years are numbers, status is its label", () => {
    const r = main.rows[0];
    expect(r[col(main, "Aadhar No")]).toBe("012345678912");
    expect(r[col(main, "APAAR Faculty ID")]).toBe("012345678901");
    expect(r[col(main, "Mobile No")]).toBe("9876543210");
    expect(r[col(main, "Date of Joining")]).toEqual(new Date(Date.UTC(2019, 5, 14)));
    expect(r[col(main, "Date of Birth")]).toEqual(new Date(Date.UTC(1992, 3, 1)));
    expect(typeof r[col(main, "Total Years of Experience")]).toBe("number");
    expect(r[col(main, "Status")]).toBe("Active");
    expect(main.rows[1][col(main, "Status")]).toBe("Resigned");
  });

  it("cleans text: stray spaces / line breaks trimmed, teaching and phones one per line", () => {
    const r = main.rows[0];
    expect(r[col(main, "Temporary Address")]).toBe("H.No: 1-146, Main Road,\nBhimavaram");
    expect(r[col(main, "Additional Phone Numbers")]).toBe("9876500000\n9876511111 (Home)");
    expect(r[col(main, "Current Teaching (Course / Year / Section / Subject)")]).toBe("B.Tech Y2-A: Maths\nB.Tech Y3-B: Physics");
  });

  it("puts each person's entry count on the Faculty sheet, linked to their first row on the field's sheet", () => {
    const fdpName = sheetNameFor(group("fdpsWorkshopsMoocsCertificationsGroup"));
    const cell = main.rows[0][col(main, "FDPs, Workshops, MOOCs & Certifications")];
    expect(cell).toEqual({ text: "2 entries", sheet: fdpName, row: FIRST_DATA_ROW });
    expect(main.rows[0][col(main, "Secondary Education")]).toEqual({ text: "1 entry", sheet: "Secondary Education", row: FIRST_DATA_ROW });
    expect(main.rows[1][col(main, "FDPs, Workshops, MOOCs & Certifications")]).toBeNull(); // nothing entered = blank, not "0"
  });

  it("lays a repeating field out one row per entry, one column per sub-field, with typed values", () => {
    const s = sheet(model, sheetNameFor(group("fdpsWorkshopsMoocsCertificationsGroup")));
    expect(s.rows).toHaveLength(2); // the person with no entries has no rows
    const [first, second] = s.rows;
    expect(first[0]).toEqual({ text: "VIT0001", sheet: MAIN_SHEET_NAME, row: FIRST_DATA_ROW }); // links back
    expect(second[0]).toBe("VIT0001");
    expect(first[1]).toBe("TEST FACULTY ONE");
    expect([first[2], second[2]]).toEqual([1, 2]);
    expect(first[col(s, "Title of the Program")]).toBe("Emerging Trends");
    expect(first[col(s, "From Date")]).toEqual(new Date(Date.UTC(2026, 5, 30)));
    expect(first[col(s, "Duration")]).toBe("5 days");
    expect(first[col(s, "Remark")]).toBe("first line");
    expect(first[col(s, "Specify type")]).toBeNull(); // not applicable = empty, never "Specify type: "
    expect(second[col(s, "Total Count")]).toBe(100);
    expect(second[col(s, "External Count")]).toBe(0);
    expect(second[col(s, "Resource Persons - Details")]).toBe("1. Dr. A, Principal\n2. Dr. B");
    expect(second[col(s, "Co-Conducting Faculty")]).toBe("2. X (Mech)\n3. Y (CSE, AI)");

    const exp = sheet(model, "Academic Experience");
    expect(exp.rows[0][col(exp, "Joining Salary")]).toBe(17000);
    expect(exp.rows[0][col(exp, "To Date")]).toEqual(new Date(Date.UTC(2019, 5, 13)));

    const sec = sheet(model, "Secondary Education");
    expect(sec.rows[0][col(sec, "Hall Ticket Number")]).toBe("0430689"); // leading zero kept
    expect(sec.rows[0][col(sec, "Percentage / CGPA")]).toBe(87.6);
  });

  it("exports only what was picked, and freezes the identity columns that were", () => {
    const m = buildFacultyWorkbookModel([PERSON], {}, ["employeeId", "legalName", "mobileNo", "ugDetailsGroup"]);
    expect(m.map((s) => s.name)).toEqual([MAIN_SHEET_NAME, "UG Details"]);
    expect(m[0].headers).toEqual(["Employee ID", "Full Name (as per SSC)", "Mobile No", "UG Details"]);
    expect(m[0].frozenCols).toBe(2);
    expect(m[1].rows).toHaveLength(0); // picked but empty: headers only
    expect(buildFacultyWorkbookModel([PERSON], {}, ["mobileNo"])[0].frozenCols).toBe(0);
  });

  it("leaves the CSV / Profile Completion flattening unchanged", () => {
    const row = buildRow(PERSON, "");
    expect(row.fdpsWorkshopsMoocsCertificationsGroup.split("\n")[0]).toMatch(/^FDPs, Workshops, MOOCs & Certifications 1: Type: FDP \| /);
    expect(row.additionalPhones).toBe("Additional Phone Numbers 1: Label:  | Number: 9876500000\nAdditional Phone Numbers 2: Label: Home | Number: 9876511111");
    expect(buildRow(EMPTY, "").ugDetailsGroup).toBe("");
  });
});

describe("toCell", () => {
  it("only converts what reads cleanly", () => {
    expect(toCell("12.5", "number")).toBe(12.5);
    expect(toCell("007", "number")).toBe("007");
    expect(toCell("8.2 CGPA", "number")).toBe("8.2 CGPA");
    expect(toCell("2019", "date")).toBe("2019"); // legacy year-only stays as typed
    expect(toCell("2019-02-30", "date")).toBe("2019-02-30"); // not a real date
    expect(toCell("  ", "text")).toBeNull();
  });
});

describe("structured faculty Excel export - rendered file", () => {
  it("writes a workbook Excel reads back with the same structure and cell types", async () => {
    const wb = renderFacultyWorkbook(ExcelJS, buildFacultyWorkbookModel([PERSON, EMPTY], {}, ALL_KEYS));
    const buf = await wb.xlsx.writeBuffer();
    const back = new ExcelJS.Workbook();
    await back.xlsx.load(buf as ArrayBuffer);

    const main = back.getWorksheet(MAIN_SHEET_NAME)!;
    expect(main.views[0]).toMatchObject({ state: "frozen", xSplit: 2, ySplit: 2 });
    const headers = (main.getRow(2).values as unknown[]).slice(1);
    const at = (h: string) => headers.indexOf(h) + 1;
    expect(main.getRow(1).getCell(1).value).toBe("Identity & Employment");
    const aadhar = main.getRow(3).getCell(at("Aadhar No"));
    expect(aadhar.value).toBe("012345678912");
    expect(aadhar.numFmt).toBe("@");
    const doj = main.getRow(3).getCell(at("Date of Joining"));
    expect(doj.value).toBeInstanceOf(Date);
    expect(doj.numFmt).toBe("dd-mm-yyyy");
    expect(main.getRow(3).getCell(at("FDPs, Workshops, MOOCs & Certifications")).value).toEqual({
      text: "2 entries", hyperlink: "#'FDPs, Workshops, MOOCs & Certs'!A3",
    });

    const fdp = back.getWorksheet("FDPs, Workshops, MOOCs & Certs")!;
    expect(fdp.getRow(1).getCell(1).value).toBe("FDPs, Workshops, MOOCs & Certifications");
    expect(fdp.getRow(3).getCell(1).value).toEqual({ text: "VIT0001", hyperlink: "#'Faculty'!A3" });
    expect(fdp.getRow(4).getCell(3).value).toBe(2);
    expect(fdp.rowCount).toBe(4);
    expect(back.worksheets.length).toBe(1 + EXPORT_FIELDS.filter((f) => f.kind === "group" && f.key !== "additionalPhones").length);
  });

  it("sizes every column so nothing is clipped: header (bold, with the filter arrow) and the widest value", async () => {
    const wide = { ...PERSON, legalName: "CHINNAM NAVEENKUMAR", nameAsPerPan: "NAVEENKUMAR CHINNAM", religion: "HINDU" } as unknown as FacultyMember;
    const model = buildFacultyWorkbookModel([wide], {}, ALL_KEYS);
    const wb = renderFacultyWorkbook(ExcelJS, model);
    const main = wb.getWorksheet(MAIN_SHEET_NAME)!;
    const sheetModel = model[0];
    sheetModel.headers.forEach((h, c) => {
      const width = main.getColumn(c + 1).width ?? 0;
      const longestWord = Math.max(...h.split(/\s+/).map((w) => visualWidth(w, true)));
      expect(width, "header " + h).toBeGreaterThanOrEqual(Math.min(longestWord + 4, 48));
      expect(width, "header " + h).toBeGreaterThanOrEqual(Math.min(Math.min(visualWidth(h, true), 22) + 4, 48));
      for (const row of sheetModel.rows) {
        const v = row[c];
        if (typeof v !== "string" || sheetModel.multiline[c]) continue;
        for (const line of v.split("\n")) expect(width, h + ": " + line).toBeGreaterThanOrEqual(Math.min(visualWidth(line) + 2, 48));
      }
    });
    // the two cases from the screenshots: a short header that the filter arrow used to cover, and an upper-case name
    expect(main.getColumn(sheetModel.headers.indexOf("Religion") + 1).width!).toBeGreaterThanOrEqual(visualWidth("Religion", true) + 4);
    expect(main.getColumn(sheetModel.headers.indexOf("Name (as per PAN)") + 1).width!).toBeGreaterThanOrEqual(visualWidth("NAVEENKUMAR CHINNAM") + 2);
    expect(visualWidth("CHINNAM NAVEENKUMAR")).toBeGreaterThan(19); // more than 19 characters wide
  });

  it("merges no cells (a merge across the frozen columns is repainted badly by Excel) and fills every band cell", async () => {
    const wb = renderFacultyWorkbook(ExcelJS, buildFacultyWorkbookModel([PERSON], {}, ALL_KEYS));
    const buf = await wb.xlsx.writeBuffer();
    const back = new ExcelJS.Workbook();
    await back.xlsx.load(buf as ArrayBuffer);
    for (const ws of back.worksheets) expect(Object.keys(ws.model.merges ?? {}).length + ((ws.model.merges as unknown[] | undefined)?.length ?? 0), ws.name).toBe(0);
    const main = back.getWorksheet(MAIN_SHEET_NAME)!;
    const bandFills = new Set<string>();
    for (let c = 1; c <= main.columnCount; c++) {
      const fill = main.getRow(1).getCell(c).fill as { fgColor?: { argb?: string } } | undefined;
      expect(fill?.fgColor?.argb, "band cell " + c).toBeTruthy();
      bandFills.add(fill!.fgColor!.argb!);
    }
    expect(bandFills.size).toBeGreaterThan(1); // each module has its own tint
    expect(main.getRow(1).getCell(1).value).toBe("Identity & Employment");
    expect(main.getRow(1).getCell(1).alignment?.horizontal).toBe("centerContinuous");
  });
});
