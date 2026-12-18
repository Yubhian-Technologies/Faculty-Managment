import { describe, expect, it } from "vitest";
import { findBlankEntry, isBlankEntry } from "./blankEntries";

describe("isBlankEntry", () => {
  it("ignores the defaults a fresh row starts with", () => {
    expect(isBlankEntry({ body: "IEEE" }, ["body"])).toBe(true);
    expect(isBlankEntry({ body: "IEEE", membershipId: " " }, ["body"])).toBe(true);
    expect(isBlankEntry({ body: "IEEE", membershipId: "M-1" }, ["body"])).toBe(false);
  });
});

describe("findBlankEntry", () => {
  it("only checks Professional Development", () => {
    expect(findBlankEntry("experience", { newLabsEstablished: [{ facilityDetails: "", outcomes: "" }] })).toBeNull();
    expect(findBlankEntry("mentorship", undefined)).toBeNull();
    expect(findBlankEntry("mentorship", {})).toBeNull();
  });

  it("passes when every row has at least one value", () => {
    expect(findBlankEntry("mentorship", {
      newLabsEstablished: [{ facilityDetails: "IoT lab", outcomes: "" }],
      fdpsWorkshopsMoocsCertifications: [{ type: "FDP", titleOfTheProgram: "AI", nameOfTheFacultyCoordinator: "" }],
      professionalMemberships: [{ body: "IEEE", membershipId: "1" }],
      awardsRecognition: [{ category: "BEST_TEACHER", titleOfAward: "", awardingAgencyBody: "", dateOfAward: "2026-01-01" }],
    })).toBeNull();
  });

  it("flags a row Add More created and nobody typed into, naming the group and position", () => {
    const hit = findBlankEntry("mentorship", {
      fdpsWorkshopsMoocsCertifications: [
        { type: "FDP", titleOfTheProgram: "AI", nameOfTheFacultyCoordinator: "" },
        { id: "x", type: "FDP", titleOfTheProgram: "", nameOfTheFacultyCoordinator: "" },
      ],
    });
    expect(hit).toMatchObject({ group: "FDPs, Workshops, MOOCs & Certifications", index: 1 });
    expect(hit?.message).toContain("#2");
  });

  it("a row with only a Type / role picked (and the auto-filled coordinator and duration) is still empty", () => {
    const hit = findBlankEntry("mentorship", {
      fdpsWorkshopsMoocsCertifications: [{ type: "WORKSHOP", participatedOrConducted: "CONDUCTED", titleOfTheProgram: "", nameOfTheFacultyCoordinator: "Dr X", duration: 0 }],
    });
    expect(hit?.index).toBe(0);
  });

  it("a certificate upload alone counts as filled", () => {
    expect(findBlankEntry("mentorship", {
      fdpsWorkshopsMoocsCertifications: [{ type: "FDP", titleOfTheProgram: "", nameOfTheFacultyCoordinator: "", certificateUrl: "https://x/y.pdf" }],
    })).toBeNull();
  });

  it("reports the first empty row across groups in form order", () => {
    const hit = findBlankEntry("mentorship", {
      academicResponsibilities: [{ category: "COMMITTEE_MEMBER", description: "" }],
      awardsRecognition: [{ category: "BEST_TEACHER", titleOfAward: "", awardingAgencyBody: "" }],
    });
    expect(hit?.group).toBe("Academic Responsibilities");
  });
});
