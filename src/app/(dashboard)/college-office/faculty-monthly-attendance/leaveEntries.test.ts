import { describe, expect, it } from "vitest";
import { leaveEntries } from "./leaveEntries";

describe("leaveEntries", () => {
  it("keeps only the filled leave cells and reports the rest", () => {
    const { entries, problems } = leaveEntries([
      { row: 2, employeeId: "A1", days: { "2026-12-01": " cl ", "2026-12-02": "", "2026-12-06": "H", "2026-12-07": "P" } },
      { row: 3, employeeId: "A2", days: { "2026-12-01": "A", "2026-12-31": "SL/2" } },
      { row: 4, employeeId: "ZZ", days: { "2026-12-01": "EL" } },
      { row: 5, employeeId: "A3", days: { "2026-12-01": "" } },
    ], new Set(["a1", "a2"]), "2026-12-25");
    expect(entries).toEqual([{ employeeId: "A1", date: "2026-12-01", code: "CL" }, { employeeId: "A1", date: "2026-12-07", code: "P" }]);
    expect(problems).toHaveLength(3);
  });
});
