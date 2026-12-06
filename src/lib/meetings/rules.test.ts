import { describe, expect, it } from "vitest";
import {
  canAddActions, canCloseMeeting, canWriteRecord, cleanAction, cleanConfig, cleanDecision, cleanPlan, cleanRecord, cleanRequest,
  coordinatorChangeError, DEFAULT_SECTIONS, DEFAULT_TYPES, isLate, nextActionStatus, nextMeetingStatus, phaseOf, shouldClose,
} from "./rules";

const today = "2026-12-10";
const base = {
  typeId: "general", title: "Department Review", date: "2026-12-12", startTime: "10:00", endTime: "11:00",
  mode: "IN_PERSON", venue: "Seminar Hall", agenda: [{ title: "Results" }, { title: "  " }, { title: "Admissions" }],
};

describe("meeting transitions", () => {
  it("walks the happy path", () => {
    expect(nextMeetingStatus("ACCEPT", "REQUESTED")).toBe("ACCEPTED");
    expect(nextMeetingStatus("PLAN", "ACCEPTED")).toBe("PLANNED");
    expect(nextMeetingStatus("PLAN", "PLANNED")).toBe("PLANNED");
    expect(nextMeetingStatus("SUBMIT_RECORD", "PLANNED")).toBe("HELD");
    expect(nextMeetingStatus("CLOSE", "HELD")).toBe("CLOSED");
  });
  it("refuses out-of-order events", () => {
    expect(nextMeetingStatus("ACCEPT", "ACCEPTED")).toBeNull(); // second Principal / VP click
    expect(nextMeetingStatus("SUBMIT_RECORD", "ACCEPTED")).toBeNull(); // not planned yet
    expect(nextMeetingStatus("CANCEL", "HELD")).toBeNull();
    expect(nextMeetingStatus("PLAN", "CLOSED")).toBeNull();
  });
  it("a proposal returns to ACCEPTED only when the HOD confirms", () => {
    expect(nextMeetingStatus("PROPOSE", "REQUESTED")).toBe("RESCHEDULE_PROPOSED");
    expect(nextMeetingStatus("CONFIRM_PROPOSAL", "RESCHEDULE_PROPOSED")).toBe("ACCEPTED");
    expect(nextMeetingStatus("ACCEPT", "RESCHEDULE_PROPOSED")).toBeNull();
  });
});

describe("windows", () => {
  it("minutes open on the day, not before", () => {
    expect(canWriteRecord("PLANNED", "2026-12-11", today)).toBe(false);
    expect(canWriteRecord("PLANNED", today, today)).toBe(true);
    expect(canWriteRecord("PLANNED", "2026-12-01", today)).toBe(true);
    expect(canWriteRecord("HELD", today, today)).toBe(false);
  });
  it("actions can be added until the meeting closes", () => {
    expect(canAddActions("PLANNED", "2026-12-11", today)).toBe(false);
    expect(canAddActions("HELD", "2026-12-01", today)).toBe(true);
    expect(canAddActions("CLOSED", "2026-12-01", today)).toBe(false);
  });
  it("phase is by IST date; closes when every action is accepted", () => {
    expect(phaseOf("2026-12-11", today)).toBe("UPCOMING");
    expect(phaseOf(today, today)).toBe("TODAY");
    expect(phaseOf("2026-12-09", today)).toBe("PAST_DATE");
    expect(shouldClose("HELD", 3, 3)).toBe(true);
    expect(shouldClose("HELD", 3, 2)).toBe(false);
    expect(shouldClose("HELD", 0, 0)).toBe(false); // none yet: the coordinator may still add some
    expect(shouldClose("PLANNED", 3, 3)).toBe(false);
    expect(canCloseMeeting("HELD", 0, 0)).toBe(true);
    expect(canCloseMeeting("HELD", 3, 2)).toBe(false);
    expect(canCloseMeeting("PLANNED", 0, 0)).toBe(false);
  });
});

describe("action review loop", () => {
  it("submit -> return -> submit again -> accept", () => {
    expect(nextActionStatus("SUBMIT", "ASSIGNED")).toBe("SUBMITTED");
    expect(nextActionStatus("RETURN", "SUBMITTED")).toBe("RETURNED");
    expect(nextActionStatus("SUBMIT", "RETURNED")).toBe("SUBMITTED");
    expect(nextActionStatus("ACCEPT", "SUBMITTED")).toBe("ACCEPTED");
  });
  it("refuses review before a submission and anything after acceptance", () => {
    expect(nextActionStatus("ACCEPT", "ASSIGNED")).toBeNull();
    expect(nextActionStatus("RETURN", "RETURNED")).toBeNull();
    expect(nextActionStatus("SUBMIT", "ACCEPTED")).toBeNull();
  });
  it("late is after the deadline day", () => {
    expect(isLate("2026-12-10", "2026-12-10")).toBe(false);
    expect(isLate("2026-12-10", "2026-12-11")).toBe(true);
  });
});

describe("cleanRequest", () => {
  it("accepts a good request and drops blank agenda points", () => {
    const r = cleanRequest(base, DEFAULT_TYPES, today);
    expect(typeof r).toBe("object");
    if (typeof r === "object") expect(r.agenda.map((a) => a.title)).toEqual(["Results", "Admissions"]);
  });
  it.each([
    [{ ...base, typeId: "nope" }, "Select a meeting type."],
    [{ ...base, title: " " }, "Enter the meeting title."],
    [{ ...base, date: "2026-12-09" }, "The meeting date can't be in the past."],
    [{ ...base, date: "2026-02-30" }, "Select the meeting date."],
    [{ ...base, endTime: "09:00" }, "The end time must be after the start time."],
    [{ ...base, venue: "" }, "Enter the venue."],
    [{ ...base, mode: "ONLINE", link: "meet.example" }, "Enter the meeting link, starting with http:// or https://."],
    [{ ...base, agenda: [] }, "Add at least one agenda point."],
  ])("refuses %#", (body, message) => {
    expect(cleanRequest(body as Record<string, unknown>, DEFAULT_TYPES, today)).toBe(message);
  });
  it("enforces a type's own required fields", () => {
    const types = [{ ...DEFAULT_TYPES[0], fields: [{ key: "ref", label: "Circular No", required: true }] }];
    expect(cleanRequest(base, types, today)).toBe("Enter Circular No.");
    const ok = cleanRequest({ ...base, extra: { ref: "C-12" } }, types, today);
    expect(typeof ok === "object" && ok.extra.ref).toBe("C-12");
  });
});

describe("plan + coordinator change", () => {
  it("keeps the coordinator out of the participant list", () => {
    expect(cleanPlan({ coordinatorUid: "c", participantUids: ["a", "c", "a", "b"] })).toEqual({ coordinatorUid: "c", participantUids: ["a", "b"], reason: "" });
    expect(cleanPlan({ participantUids: [] })).toBe("Select the faculty coordinator.");
  });
  it("a replacement needs a reason; the first assignment does not", () => {
    expect(coordinatorChangeError(undefined, "c", "")).toBeNull();
    expect(coordinatorChangeError("c", "c", "")).toBeNull();
    expect(coordinatorChangeError("c", "d", "")).toBe("Enter the reason for changing the coordinator.");
    expect(coordinatorChangeError("c", "d", "On leave")).toBeNull();
  });
});

describe("cleanDecision", () => {
  it("accept needs nothing; decline and propose need a note", () => {
    expect(cleanDecision({ decision: "ACCEPT" }, today)).toEqual({ decision: "ACCEPT", remark: "" });
    expect(cleanDecision({ decision: "DECLINE" }, today)).toBe("Enter the reason for declining.");
    expect(cleanDecision({ decision: "PROPOSE", remark: "Busy", date: "2026-12-15", startTime: "14:00" }, today)).toMatchObject({ date: "2026-12-15" });
    expect(cleanDecision({ decision: "PROPOSE", remark: "Busy", date: "2026-12-01", startTime: "14:00" }, today)).toBe("Select the proposed date.");
  });
});

describe("cleanRecord", () => {
  const people = new Map([["h", "HOD"], ["c", "Coordinator"], ["f", "Faculty"]]);
  const att = { h: "PRESENT", c: "PRESENT", f: "ABSENT" };
  it("saves a draft with nothing required", () => {
    expect(typeof cleanRecord({ sections: {}, attendance: {} }, DEFAULT_SECTIONS, people, false)).toBe("object");
  });
  it("submit needs the MoM and everyone's attendance", () => {
    expect(cleanRecord({ sections: {}, attendance: att }, DEFAULT_SECTIONS, people, true)).toBe("Fill in Minutes of the Meeting.");
    expect(cleanRecord({ sections: { mom: "Discussed" }, attendance: { h: "PRESENT" } }, DEFAULT_SECTIONS, people, true)).toBe("Mark attendance for everyone before submitting.");
    expect(typeof cleanRecord({ sections: { mom: "Discussed" }, attendance: att }, DEFAULT_SECTIONS, people, true)).toBe("object");
  });
  it("item owners must be in the meeting; names come from the server, not the client", () => {
    const bad = cleanRecord({ sections: { mom: "x", targets: [{ text: "Pass 90%", ownerUid: "zzz" }] } }, DEFAULT_SECTIONS, people, false);
    expect(bad).toBe("Targets: the owner must be someone in the meeting.");
    const ok = cleanRecord({ sections: { mom: "x", targets: [{ text: "Pass 90%", ownerUid: "f", ownerName: "Fake", date: "2026-12-30" }] } }, DEFAULT_SECTIONS, people, false);
    expect(typeof ok === "object" && (ok.sections.targets as { ownerName: string }[])[0].ownerName).toBe("Faculty");
  });
  it("ignores attendance for strangers and unknown sections", () => {
    const r = cleanRecord({ sections: { mom: "x", hack: "y" }, attendance: { zzz: "PRESENT", f: "EXCUSED" } }, DEFAULT_SECTIONS, people, false);
    expect(r).toEqual(expect.objectContaining({ attendance: { f: "EXCUSED" } }));
    expect(typeof r === "object" && "hack" in r.sections).toBe(false);
  });
});

describe("cleanAction", () => {
  const assignable = new Set(["f", "g"]);
  const body = {
    title: "Prepare NBA file", assigneeUid: "f", deadline: "2026-12-20", responsibility: "Criterion 4",
    mappings: [{ label: "Target", value: "NBA" }, { label: "", value: "x" }], linkedItemIds: ["i1", "i1"],
  };
  it("accepts any mapping the coordinator adds and drops blank ones", () => {
    const r = cleanAction(body, assignable, "2026-12-12");
    expect(typeof r === "object" && r.mappings).toEqual([{ label: "Target", value: "NBA" }]);
    expect(typeof r === "object" && r.linkedItemIds).toEqual(["i1"]);
  });
  it.each([
    [{ ...body, assigneeUid: "zzz" }, "Select a faculty member from the meeting."],
    [{ ...body, deadline: "2026-12-01" }, "The deadline can't be before the meeting date."],
    [{ ...body, responsibility: "" }, "Enter the responsibility."],
    [{ ...body, title: "" }, "Enter the action item."],
  ])("refuses %#", (b, message) => {
    expect(cleanAction(b, assignable, "2026-12-12")).toBe(message);
  });
});

describe("cleanConfig", () => {
  it("keeps the Minutes section and at least one active type", () => {
    expect(cleanConfig({ types: DEFAULT_TYPES, sections: DEFAULT_SECTIONS })).toMatchObject({ sections: expect.any(Array) });
    expect(cleanConfig({ types: [], sections: DEFAULT_SECTIONS })).toBe("Keep at least one active meeting type.");
    expect(cleanConfig({ types: DEFAULT_TYPES, sections: [{ key: "x", label: "Other" }] })).toBe("The Minutes of the Meeting section must stay.");
  });
});
