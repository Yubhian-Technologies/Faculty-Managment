import { describe, expect, it } from "vitest";
import { actingName } from "./adminActor";

describe("actingName", () => {
  it("tags a College Admin's decisions, once", () => {
    expect(actingName({ realRole: "COLLEGE_ADMIN" }, "VWU Admin")).toBe("VWU Admin (College Admin)");
    expect(actingName({ realRole: "COLLEGE_ADMIN" }, "VWU Admin (College Admin)")).toBe("VWU Admin (College Admin)");
    expect(actingName({ realRole: "COLLEGE_ADMIN" }, "")).toBe("College Admin");
  });
  it("leaves everyone else's name as it is", () => {
    expect(actingName({ realRole: "PRINCIPAL" }, "Dr. Rao")).toBe("Dr. Rao");
    expect(actingName({}, undefined)).toBe("");
  });
});
