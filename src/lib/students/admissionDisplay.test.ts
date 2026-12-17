import { describe, expect, it } from "vitest";
import { admissionDisplay } from "./principalView";

describe("admissionDisplay", () => {
  it("uses the stored Admission Type in the page's wording", () => {
    expect(admissionDisplay({ admissionType: "CONV" })).toBe("CAT-A(FR)");
    expect(admissionDisplay({ admissionType: "Cat-B Mq", studentType: "Regular" })).toBe("CAT-B");
    expect(admissionDisplay({ admissionType: "SPOT" })).toBe("Spot Admission");
    expect(admissionDisplay({ admissionType: "Lateral" })).toBe("Lateral Entry");
    expect(admissionDisplay({ admissionType: "Regular" })).toBe("Regular");
  });
  it("shows Lateral Entry for a Lateral Student Type, whatever the stored Admission Type", () => {
    expect(admissionDisplay({ admissionType: "CONVENER", studentType: "Lateral" })).toBe("Lateral Entry");
    expect(admissionDisplay({ admissionType: "SPOT", studentType: "Lateral" })).toBe("Lateral Entry");
    expect(admissionDisplay({ admissionType: "", studentType: "Lateral" })).toBe("Lateral Entry");
    expect(admissionDisplay({ studentType: " lateral " })).toBe("Lateral Entry");
  });
  it("stays blank otherwise", () => {
    expect(admissionDisplay({ admissionType: "", studentType: "Regular" })).toBe("");
    expect(admissionDisplay({})).toBe("");
  });
});
