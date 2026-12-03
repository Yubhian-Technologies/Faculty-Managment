import { describe, expect, it } from "vitest";
import { matchesMentor, mentorOptionsOf, NO_MENTOR, parseMentorParam } from "./mentorFilter";

describe("mentor filter", () => {
  const a = { mentorUid: "m1", mentorName: "Dr. Rao" };
  const b = { mentorUid: "m2", mentorName: "Anil" };
  const none = {};

  it("matches one mentor, no mentor, or everyone", () => {
    expect(matchesMentor(a, "m1")).toBe(true);
    expect(matchesMentor(b, "m1")).toBe(false);
    expect(matchesMentor(none, NO_MENTOR)).toBe(true);
    expect(matchesMentor(a, NO_MENTOR)).toBe(false);
    expect(matchesMentor(a, "")).toBe(true);
    expect(matchesMentor(none, undefined)).toBe(true);
  });

  it("lists the mentors (by name, with counts) and how many have none", () => {
    expect(mentorOptionsOf([a, b, a, none])).toEqual({
      mentors: [{ uid: "m2", name: "Anil", count: 1 }, { uid: "m1", name: "Dr. Rao", count: 2 }],
      noMentor: 1,
    });
  });

  it("accepts only a uid-shaped value or the no-mentor marker", () => {
    expect(parseMentorParam("m1")).toBe("m1");
    expect(parseMentorParam(NO_MENTOR)).toBe(NO_MENTOR);
    expect(parseMentorParam("a/b")).toBe("");
    expect(parseMentorParam(null)).toBe("");
  });
});
