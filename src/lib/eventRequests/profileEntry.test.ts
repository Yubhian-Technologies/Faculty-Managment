import { describe, expect, it } from "vitest";
import type { EventRequest } from "./types";
import { buildTrainingEntry, entryIdOf, roleOf } from "./profileEntry";

const req = (over: Partial<EventRequest["payload"]> = {}): EventRequest => ({
  id: "r1", kind: "FACULTY_EXTERNAL_EVENT", collegeId: "c", status: "APPROVED", chain: ["HOD", "PRINCIPAL", "ACCOUNTS"], stageIndex: 3, pendingKey: null,
  scope: "CSE", requesterUid: "u1", requesterName: "Dr A", requesterType: "FACULTY", history: [], effectStatus: "PENDING", version: 1,
  createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z",
  payload: {
    eventType: "EXTERNAL", title: "AI FDP", startDate: "2026-12-10", endDate: "2026-12-12", venue: "Chennai", description: "d", expectedOutcomes: "o", purpose: "p",
    eventScope: "NATIONAL", facultyName: "Dr A", department: "CSE", brochureUrl: "https://b", training: { type: "FDP", participatedOrConducted: "PARTICIPATED", modeOfTheProgram: "OFFLINE", remark: "good", otherDetails: "x" }, ...over,
  },
});

describe("profile entry from an approved event request", () => {
  it("the role is what the faculty member chose, even on an internal event; an older request falls back to its event kind", () => {
    expect(roleOf(req({ eventType: "INTERNAL", training: { type: "FDP", participatedOrConducted: "PARTICIPATED", modeOfTheProgram: "OFFLINE" } }))).toBe("PARTICIPATED");
    expect(roleOf(req({ eventType: "INTERNAL", training: { type: "FDP", modeOfTheProgram: "OFFLINE" } }))).toBe("CONDUCTED");
  });

  it("an external event is Participated, with the request's own title, dates, place and level", () => {
    const e = buildTrainingEntry(req())!;
    expect(e).toMatchObject({
      id: entryIdOf("r1"), type: "FDP", participatedOrConducted: "PARTICIPATED", titleOfTheProgram: "AI FDP", fromDate: "2026-12-10", toDate: "2026-12-12",
      duration: 3, place: "Chennai", nationalInternational: "NATIONAL", modeOfTheProgram: "OFFLINE", remark: "good", brochureUrl: "https://b", nameOfTheFacultyCoordinator: "",
    });
    expect(e.beneficiaries).toBeUndefined(); // a participant has no beneficiaries or resource persons
    expect(e.numberOfResourcePersons).toBeUndefined();
  });

  it("an internal event is Conducted: coordinator, beneficiaries, invited experts as resource persons, no self as co-conductor", () => {
    const e = buildTrainingEntry(req({
      eventType: "INTERNAL",
      training: { type: "WORKSHOP", participatedOrConducted: "CONDUCTED", modeOfTheProgram: "OFFLINE", beneficiaries: "FACULTY", internalCount: 10, externalCount: 4, totalCount: 14, remark: "ignored", numberOfResourcePersons: 1, resourcePersonsDetails: ["Ravi, CTO, TCS"],
        coConductingFaculty: [{ order: 2, facultyId: "me", name: "Dr A", department: "CSE" }, { order: 3, facultyId: "f2", name: "Dr B", department: "ECE" }] },
    }), "me")!;
    expect(e).toMatchObject({ participatedOrConducted: "CONDUCTED", nameOfTheFacultyCoordinator: "Dr A", beneficiaries: "FACULTY", internalCount: 10, externalCount: 4, totalCount: 14, numberOfResourcePersons: 1, resourcePersonsDetails: ["Ravi, CTO, TCS"] });
    expect(e.coConductingFaculty).toEqual([{ order: 2, facultyId: "f2", name: "Dr B", department: "ECE" }]);
    expect(e.remark).toBeUndefined();
  });

  it("keeps every other profile field of the entry as entered, with the certificate from the closure", () => {
    const e = buildTrainingEntry(req({ eventType: "INTERNAL", training: { type: "SEMINAR", participatedOrConducted: "CONDUCTED", modeOfTheProgram: "ONLINE", beneficiaries: "STUDENTS", totalCount: 60, numberOfResourcePersons: 0, resourcePersonsDetails: [] }, closure: { status: "VERIFIED", submittedAt: "2026-12-13T00:00:00Z", certificateUrl: "https://c", outcomes: "o" } }))!;
    expect(e).toMatchObject({ beneficiaries: "STUDENTS", totalCount: 60, numberOfResourcePersons: 0, certificateUrl: "https://c" }); // the certificate is the one entered when closing the event
  });

  it("an NPTEL/MOOC or certification has weeks and no role, dates or beneficiaries", () => {
    const m = buildTrainingEntry(req({ training: { type: "MOOC", modeOfTheProgram: "ONLINE", numberOfWeeks: 12, beneficiaries: "STUDENTS" } }))!;
    expect(m).toMatchObject({ numberOfWeeks: 12 });
    expect(m.participatedOrConducted).toBeUndefined();
    expect(m.fromDate).toBeUndefined();
    expect(m.beneficiaries).toBeUndefined();
    const c = buildTrainingEntry(req({ training: { type: "CERTIFICATION", modeOfTheProgram: "ONLINE", numberOfWeeks: 4, certificationType: "VEDIC" } }))!;
    expect(c.certificationType).toBe("VEDIC");
  });

  it("placement training and alumni talks are always Conducted; an older request without details adds nothing", () => {
    expect(roleOf(req({ training: { type: "PLACEMENT_TRAINING", modeOfTheProgram: "OFFLINE" } }))).toBe("CONDUCTED");
    expect(buildTrainingEntry(req({ training: undefined }))).toBeNull();
  });
});
