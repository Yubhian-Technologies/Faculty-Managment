import { describe, expect, it } from "vitest";
import type { EventRequest } from "./types";
import { REGISTER_HEADERS, eventDays, facultySummaryRows, monthRange, overviewLines, registerRows, selectForReport } from "./report";

const req = (id: string, uid: string, over: Partial<EventRequest["payload"]> = {}, status: EventRequest["status"] = "APPROVED"): EventRequest => ({
  id, kind: "FACULTY_EXTERNAL_EVENT", collegeId: "c", status, chain: ["HOD", "PRINCIPAL", "ACCOUNTS"], stageIndex: status === "APPROVED" ? 3 : 0, pendingKey: null,
  scope: "CSE", requesterUid: uid, requesterName: uid.toUpperCase(), requesterType: "FACULTY", history: [], effectStatus: "NONE", version: 1,
  createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z",
  payload: { eventType: "EXTERNAL", title: `E${id}`, startDate: "2026-11-10", endDate: "2026-11-11", venue: "V", description: "d", expectedOutcomes: "o", purpose: "p", facultyName: uid.toUpperCase(), department: "CSE", ...over },
});

describe("event report", () => {
  it("counts days inclusively and reads months", () => {
    expect(eventDays("2026-11-10", "2026-11-12")).toBe(3);
    expect(monthRange("2026-02")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(monthRange("2026-13")).toBeNull();
  });

  it("keeps events overlapping the range and, by default, only approved ones", () => {
    const rows = [req("1", "a"), req("2", "a", { startDate: "2026-12-05", endDate: "2026-12-06" }), req("3", "b", {}, "REJECTED"), req("4", "b", { startDate: "2026-10-31", endDate: "2026-11-01" })];
    expect(selectForReport(rows, { from: "2026-11-01", to: "2026-11-30", status: "APPROVED" }).map((r) => r.id)).toEqual(["4", "1"]);
    expect(selectForReport(rows, { from: "2026-11-01", to: "2026-11-30", status: "ALL" }).map((r) => r.id)).toEqual(["4", "1", "3"]);
  });

  it("summarises per faculty and lists resource persons and the profile fields", () => {
    const rows = [
      req("1", "a"),
      req("2", "a", { eventType: "INTERNAL", training: { type: "WORKSHOP", modeOfTheProgram: "OFFLINE", numberOfResourcePersons: 2, resourcePersonsDetails: ["Ravi, TCS", "Sita"] } }),
      req("3", "b", { startDate: "2026-11-10", endDate: "2026-11-10" }),
    ];
    expect(facultySummaryRows(rows)).toEqual([[1, "A", "CSE", 1, 1, 2, 4, 0, 2], [2, "B", "CSE", 1, 0, 1, 1, 0, 0]]);
    expect(overviewLines(rows)).toContainEqual(["Resource Persons Invited", 2]);
    expect(registerRows(rows, "2026-12-09")[1][REGISTER_HEADERS.indexOf("Resource Persons")]).toBe("Ravi, TCS; Sita");
    expect(registerRows(rows, "2026-12-09")[0][REGISTER_HEADERS.indexOf("Event Status")]).toBe("Completed");
    const row = registerRows(rows, "2026-12-09")[1];
    expect(row[REGISTER_HEADERS.indexOf("Type of Program")]).toBe("Workshop");
    expect(row[REGISTER_HEADERS.indexOf("Participated / Conducted")]).toBe("Conducted");
    expect(row[REGISTER_HEADERS.indexOf("Mode of the Program")]).toBe("Offline");
  });
});
