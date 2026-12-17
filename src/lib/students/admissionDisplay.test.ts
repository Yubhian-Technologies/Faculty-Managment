import { describe, expect, it } from "vitest";
import { admissionDisplay } from "./principalView";

describe("admissionDisplay", () => {
  it("uses the stored Admission Type in the page's wording", () => {
    expect(admissionDisplay({ admissionType: "CONV" })).toBe("CAT-A(FR)");
    expect(admissionDisplay({ admissionType: "Cat-B Mq", studentType: "Lateral" })).toBe("CAT-B");
    expect(admissionDisplay({ admissionType: "SPOT" })).toBe("Spot Admission");
    expect(admissionDisplay({ admissionType: "Lateral" })).toBe("Lateral Entry");
    expect(admissionDisplay({ admissionType: "Regular" })).toBe("Regular");
  });
  it("shows Lateral Entry when none is stored and the Student Type is Lateral", () => {
    expect(admissionDisplay({ admissionType: "", studentType: "Lateral" })).toBe("Lateral Entry");
    expect(admissionDisplay({ studentType: " lateral " })).toBe("Lateral Entry");
  });
  it("stays blank otherwise", () => {
    expect(admissionDisplay({ admissionType: "", studentType: "Regular" })).toBe("");
    expect(admissionDisplay({})).toBe("");
  });
});
