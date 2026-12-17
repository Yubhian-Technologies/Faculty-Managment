import { beforeEach, describe, expect, it } from "vitest";
import { mainDepartmentName, registerDepartments } from "./mainDepartment";
import { getHodSignatureLabel } from "./gridModel";

describe("main department of a sub-department", () => {
  beforeEach(() => {
    registerDepartments([
      { id: "ai", name: "Artificial Intelligence" },
      { id: "aiml", name: "CSE [AI&ML]", parentDepartmentId: "ai" },
      { id: "cse", name: "Computer Science and Engineering" },
      { id: "bs", name: "Basic Science" },
      { id: "bsc", name: "Basic Science - Chemistry", parentDepartmentId: "bs" },
    ]);
  });
  it("gives the parent for a sub-department and the name itself otherwise", () => {
    expect(mainDepartmentName("CSE [AI&ML]")).toBe("Artificial Intelligence");
    expect(mainDepartmentName("cse [ai&ml]")).toBe("Artificial Intelligence");
    expect(mainDepartmentName("Computer Science and Engineering")).toBe("Computer Science and Engineering");
    expect(mainDepartmentName("Unknown")).toBe("Unknown");
  });
  it("signs a sub-department's timetable with the main department's HOD", () => {
    expect(getHodSignatureLabel("CSE [AI&ML]")).toBe("HOD-AI");
    expect(getHodSignatureLabel("Computer Science and Engineering")).toBe("HOD-CSE");
  });
});
