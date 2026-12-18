import { describe, expect, it } from "vitest";
import { hostelCollegeAllowed, isHostelNavHref, isHostelPagePath } from "./enabled";

describe("hostel switch", () => {
  it("is off unless HOSTEL_COLLEGES names the college or says ALL", () => {
    expect(hostelCollegeAllowed("c1", "Siva Institute of Technology", undefined)).toBe(false);
    expect(hostelCollegeAllowed("c1", "x", "")).toBe(false);
    expect(hostelCollegeAllowed("c1", "x", "c2, c3")).toBe(false);
    expect(hostelCollegeAllowed("c1", "x", "c2, c1")).toBe(true);
    expect(hostelCollegeAllowed("c1", "x", "ALL")).toBe(true);
  });
  it("sends hostel pages away but leaves other pages and staff profiles alone", () => {
    for (const p of ["/administration/hostel", "/administration/hostel/wardens/new", "/deputy-chief-warden", "/deputy-chief-warden/rooms", "/warden", "/warden/caretakers/new", "/hostel/students", "/hostel/incidents", "/principal/hostel-students", "/student/hostel", "/student/hostel-rep", "/student/hostel-attendance"]) {
      expect(isHostelPagePath(p), p).toBe(true);
    }
    for (const p of ["/warden/profile", "/warden/profile/edit", "/deputy-chief-warden/profile", "/hostel", "/hostel/leave", "/hostel/profile", "/administration", "/administration/users", "/student/shows", "/student", "/wardenship"]) {
      expect(isHostelPagePath(p), p).toBe(false);
    }
  });
  it("hides the hostel menu entries", () => {
    expect(isHostelNavHref("/administration/hostel/assets")).toBe(true);
    expect(isHostelNavHref("/student/hostel")).toBe(true);
    expect(isHostelNavHref("/student/hostel-notices")).toBe(true);
    expect(isHostelNavHref("/student/hostel-rules")).toBe(true);
    expect(isHostelNavHref("/student/hostel-issues")).toBe(true);
    expect(isHostelNavHref("/student/shows")).toBe(false);
  });
});
