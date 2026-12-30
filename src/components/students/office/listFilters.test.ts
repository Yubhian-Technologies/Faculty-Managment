import { describe, expect, it } from "vitest";
import { DEFAULT_PAGE_SIZE, filtersToParams, ordinalYear, overviewQueryOf, restoreListState, type StudentListFilters } from "./listFilters";

const none: StudentListFilters = {
  search: "", department: "all", coreDepartment: "all", years: "", course: "all", year: "all",
  studentType: "all", rollFrom: "", rollTo: "", section: "all", mentor: "all",
};

describe("office student list filters", () => {
  it("sends nothing when nothing is filtered", () => {
    expect(filtersToParams(none).toString()).toBe("");
  });
  it("sends the department's years only while All years is picked", () => {
    const f = { ...none, department: "ECE", years: "2,3" };
    expect(filtersToParams(f).get("years")).toBe("2,3");
    expect(filtersToParams({ ...f, year: "2" }).get("years")).toBeNull();
  });
  it("turns Student Type into a status or an entry filter", () => {
    expect(filtersToParams({ ...none, studentType: "Detained" }).get("status")).toBe("DETAINED");
    expect(filtersToParams({ ...none, studentType: "Discontinued" }).get("status")).toBe("DISCONTINUED");
    expect(filtersToParams({ ...none, studentType: "Lateral" }).get("entry")).toBe("lateral");
  });
  it("builds the overview query from department, branch, course and year", () => {
    expect(overviewQueryOf({ ...none, department: "ECE", coreDepartment: "EVT", course: "B.Tech", years: "2,3", search: "a" }))
      .toBe("department=ECE&coreDepartment=EVT&course=B.Tech&years=2%2C3");
  });
  it("restores a list from the address bar, ignoring junk", () => {
    const r = restoreListState(new URLSearchParams("load=1&tab=strength&q=ram&year=x&years=1;2&pageSize=999&page=3"));
    expect(r).toMatchObject({ load: true, tab: "strength", page: 3, pageSize: DEFAULT_PAGE_SIZE });
    expect(r.filters).toMatchObject({ search: "ram", year: "all", years: "" });
  });
  it("names years", () => {
    expect([1, 2, 3, 4].map(ordinalYear)).toEqual(["1st Year", "2nd Year", "3rd Year", "4th Year"]);
  });
});
