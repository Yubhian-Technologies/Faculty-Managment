import { describe, expect, it } from "vitest";
import type { TrainingEntry } from "@/types";
import type { EventRequest } from "@/lib/eventRequests/types";
import { countEvents } from "./counts";
import { mergeEvents, type FacultySource } from "./merge";

const entry = (over: Partial<TrainingEntry>): TrainingEntry => ({ type: "FDP", titleOfTheProgram: "AI FDP", nameOfTheFacultyCoordinator: "", ...over });
const person = (over: Partial<FacultySource>): FacultySource => ({ facultyId: "f1", userUid: "u1", name: "A", employeeId: "E1", department: "CSE", entries: [], ...over });

function request(over: Partial<EventRequest> & { id: string }): EventRequest {
  return {
    kind: "FACULTY_EXTERNAL_EVENT", status: "APPROVED", requesterUid: "u1", requesterName: "A", createdAt: "2026-01-01T00:00:00Z",
    payload: {
      eventType: "EXTERNAL", title: "Req Event", startDate: "2026-02-01", endDate: "2026-02-02", venue: "X", facultyName: "A", department: "CSE",
      training: { type: "WORKSHOP", participatedOrConducted: "PARTICIPATED", modeOfTheProgram: "ONLINE" },
    },
    ...over,
  } as unknown as EventRequest;
}

describe("mergeEvents", () => {
  it("lists a profile-only entry", () => {
    const rows = mergeEvents([person({ entries: [entry({ id: "p1" })] })], []);
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe("PROFILE");
  });

  it("lists an approved request that is not on the profile", () => {
    const rows = mergeEvents([person({})], [request({ id: "r1" })]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: "REQUEST", facultyId: "f1", department: "CSE", eventType: "EXTERNAL" });
    expect(rows[0].entry.titleOfTheProgram).toBe("Req Event");
  });

  it("counts a request that is also on the profile once", () => {
    const rows = mergeEvents([person({ entries: [entry({ id: "event-request-r1" })] })], [request({ id: "r1" })]);
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe("BOTH");
  });

  it("ignores requests that are not approved", () => {
    expect(mergeEvents([person({})], [request({ id: "r1", status: "PENDING" })])).toHaveLength(0);
  });
});

describe("countEvents", () => {
  it("counts a co-conducted event once per department but once for each person", () => {
    const shared = entry({ id: "shared" });
    const rows = mergeEvents([
      person({ facultyId: "f1", entries: [shared] }),
      person({ facultyId: "f2", userUid: "u2", name: "B", entries: [shared, entry({ id: "mine", type: "WORKSHOP" })] }),
    ], []);
    const c = countEvents(rows);
    expect(c.total).toBe(2);
    expect(c.byDepartment[0]).toMatchObject({ department: "CSE", total: 2, people: 2 });
    expect(c.byPerson.find((p) => p.name === "B")?.total).toBe(2);
    expect(c.byType.every((t) => t.count > 0)).toBe(true);
  });
});
