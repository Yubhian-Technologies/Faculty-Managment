import { describe, expect, it } from "vitest";
import { cleanMidReportConfig, midReportIsOn, readMidReportConfig, renderMidReportBody, SAMPLE_MID_REPORT_VARIABLES, VIT_APPROVED_TEMPLATE, VWU_APPROVED_TEMPLATE } from "./midReportConfig";

// The Super Admin's per-college setup of HOD WhatsApp Notifications: what is accepted, when it counts as on, the preview.

const vwu = { ...VWU_APPROVED_TEMPLATE, enabled: true };

describe("cleanMidReportConfig", () => {
  it("accepts the approved VWU template switched on", () => {
    const r = cleanMidReportConfig(vwu);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toMatchObject({ enabled: true, templateId: "67febc47-aef4-4536-9c83-78d413e4832c", channelId: "618e486b-7d85-442c-8b26-d654e9fc2564" });
  });
  it("refuses ids that are not UUIDs, a bad template name or language", () => {
    expect(cleanMidReportConfig({ ...vwu, templateId: "67febc47" }).ok).toBe(false);
    expect(cleanMidReportConfig({ ...vwu, channelId: "my channel" }).ok).toBe(false);
    expect(cleanMidReportConfig({ ...vwu, templateName: "Student Report" }).ok).toBe(false);
    expect(cleanMidReportConfig({ ...vwu, languageCode: "english" }).ok).toBe(false);
  });
  it("needs {{1}} to {{8}} in the message text, and nothing after {{8}}", () => {
    const missing = cleanMidReportConfig({ ...vwu, body: vwu.body.replace("{{7}}", "") });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error).toContain("{{7}}");
    expect(cleanMidReportConfig({ ...vwu, body: `${vwu.body} {{9}}` }).ok).toBe(false);
  });
  it("switching on needs every field; off may be saved incomplete or blank", () => {
    expect(cleanMidReportConfig({ ...vwu, channelId: "" }).ok).toBe(false);
    expect(cleanMidReportConfig({ ...vwu, enabled: false, channelId: "" }).ok).toBe(true);
    expect(cleanMidReportConfig({}).ok).toBe(true);
  });
  it("trims and lower-cases the ids", () => {
    const r = cleanMidReportConfig({ ...vwu, templateId: "  67FEBC47-AEF4-4536-9C83-78D413E4832C " });
    expect(r.ok && r.value.templateId).toBe("67febc47-aef4-4536-9c83-78d413e4832c");
  });
});

describe("on / preview", () => {
  it("is on only when switched on and complete", () => {
    expect(midReportIsOn(readMidReportConfig(vwu))).toBe(true);
    expect(midReportIsOn(readMidReportConfig({ ...vwu, enabled: false }))).toBe(false);
    expect(midReportIsOn(readMidReportConfig({ ...vwu, templateId: "" }))).toBe(false);
    expect(midReportIsOn(readMidReportConfig(undefined))).toBe(false);
  });
  it("fills the college's own body with the 8 values", () => {
    const text = renderMidReportBody(vwu.body, SAMPLE_MID_REPORT_VARIABLES);
    expect(text).toContain("your ward K. Anjali (Registration Number: 26BV1A05A1)");
    expect(text).toContain("Aggregate Attendance: 83.84 percent");
    expect(text).not.toMatch(/\{\{\d\}\}/);
  });
});

describe("values chosen per college", () => {
  const base = { enabled: true, templateName: "student_report", templateId: VWU_APPROVED_TEMPLATE.templateId, channelId: VWU_APPROVED_TEMPLATE.channelId, languageCode: "en_US" };
  const eleven = Array.from({ length: 11 }, (_, i) => `v${i + 1}: {{${i + 1}}}`).join("\n");
  it("an 11-value template saves when 11 values are chosen", () => {
    const r = cleanMidReportConfig({ ...base, body: eleven, variables: ["studentName", "rollNumber", "section", "reportDate", "academicYear", "held", "attended", "percent", "subjectMarks", "classInCharge", "hodName"] });
    expect(r.ok).toBe(true);
  });
  it("more {{n}} in the text than values chosen is refused with what to do", () => {
    const r = cleanMidReportConfig({ ...base, body: eleven });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("{{9}} to {{11}}");
  });
  it("an unchosen value is refused by its number", () => {
    const r = cleanMidReportConfig({ ...base, body: "{{1}} {{2}}", variables: ["studentName", ""] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("Choose what fills {{2}}.");
  });
  it("a setting saved before the choice reads as the original 8", () => {
    expect(readMidReportConfig({ enabled: true }).variables).toEqual(["studentName", "rollNumber", "reportDate", "held", "attended", "percent", "midLabel", "subjectMarks"]);
  });
});

describe("the approved VIT template", () => {
  const CH = "618e486b-7d85-442c-8b26-d654e9fc2564";
  it("is accepted once the college's own Channel ID is entered, with all 15 values", () => {
    const r = cleanMidReportConfig({ ...VIT_APPROVED_TEMPLATE, channelId: CH, enabled: true });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toMatchObject({ templateName: "student_attendance_mid_marks_vit", templateId: "66d7776a-e02e-4166-8480-cfb342d0bc3d" });
    expect(VIT_APPROVED_TEMPLATE.variables).toHaveLength(15);
  });
  it("cannot be switched on until a Channel ID is entered", () => {
    expect(cleanMidReportConfig({ ...VIT_APPROVED_TEMPLATE, enabled: true }).ok).toBe(false);
  });
  it("its text holds {{1}} to {{15}} and the preview fills every one", () => {
    const text = renderMidReportBody(VIT_APPROVED_TEMPLATE.body, ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o"]);
    expect(text).not.toMatch(/\{\{\d+\}\}/);
    expect(text).toContain("HOD: n (Mobile: o)");
    expect(text).toContain("Vishnu Institute of Technology.");
  });
});
