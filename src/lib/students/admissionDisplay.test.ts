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
  it("groups every Management-quota spelling under CAT-B, case and spacing ignored", () => {
    for (const v of ["Management", "MANAGEMENT", "management", " Management ", "Management Quota", "MGMT", "Mgmt", "MGT", "MQ", "M", "BCAT", "B-CAT", "B Category", "CAT-B", "Cat-B", "CAT B", "Cat-B Mq", "CAT-B MQ", "  cat-b   mq ", "Category B"]) {
      expect(admissionDisplay({ admissionType: v }), v).toBe("CAT-B");
    }
  });
  it("never puts an unrelated Admission Type under CAT-B", () => {
    for (const v of ["Convenor", "CONVENER", "CONV", "Direct", "SPOT", "Spot Admission", "NRI", "Regular", "C", "S", "CAT-A", "CAT-A(FR)", "CAT-A(NFR)", "MAN", "MBA", "MS", "Merit", "Optional; e.g. Direct, Management, Convenor"]) {
      expect(admissionDisplay({ admissionType: v }), v).not.toBe("CAT-B");
    }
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
