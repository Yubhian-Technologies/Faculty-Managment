import { describe, expect, it } from "vitest";
import { actionLabel, detailText, sectionOfAction } from "./model";

describe("sectionOfAction", () => {
  it("sorts the logged actions into the report sections", () => {
    expect(sectionOfAction("CERTIFICATE_HOD_APPROVED")).toBe("CERTIFICATE_ACTIONS");
    expect(sectionOfAction("STUDENT_PERMISSION_APPROVED")).toBe("PERMISSIONS");
    expect(sectionOfAction("ON_DUTY_REJECTED")).toBe("PERMISSIONS");
    expect(sectionOfAction("GATE_PASS_APPROVED")).toBe("GATE_PASSES");
    expect(sectionOfAction("LEAVE_HOD_APPROVED")).toBe("LEAVE");
    expect(sectionOfAction("STUDENT_ROLL_CHANGED")).toBe("STUDENT_CHANGES");
    expect(sectionOfAction("STUDENT_SECTION_DISTRIBUTED")).toBe("STUDENT_CHANGES");
  });
  it("leaves out setup changes, issues listed from the register, attendance and unrelated actions", () => {
    expect(sectionOfAction("CERTIFICATE_CONFIG_CHANGED")).toBeNull();
    expect(sectionOfAction("CERTIFICATE_ISSUED")).toBeNull();
    expect(sectionOfAction("LEAVE_ROUTING_UPDATED")).toBeNull();
    expect(sectionOfAction("STUDENT_ATTENDANCE_PAST_IMPORT")).toBeNull();
    expect(sectionOfAction("SECTION_UPDATED")).toBeNull();
    expect(sectionOfAction("")).toBeNull();
  });
});

describe("actionLabel", () => {
  it("reads as words without repeating the section name", () => {
    expect(actionLabel("LEAVE_HOD_APPROVED")).toBe("HOD Approved");
    expect(actionLabel("CERTIFICATE_RETURNED")).toBe("Returned");
    expect(actionLabel("GATE_PASS_REJECTED")).toBe("Rejected");
    expect(actionLabel("STUDENT_ROLL_CHANGED")).toBe("Student Roll Changed");
  });
});

describe("detailText", () => {
  it("prints plain values with readable names and no ids", () => {
    expect(detailText({ rollNumber: "26A1", amount: 5000, studentId: "abc", nested: { a: 1 }, empty: "" })).toBe("Roll Number: 26A1; Amount: 5000");
    expect(detailText({ fields: ["name", "section"] })).toBe("Fields: name, section");
    expect(detailText(undefined)).toBe("");
  });
});
