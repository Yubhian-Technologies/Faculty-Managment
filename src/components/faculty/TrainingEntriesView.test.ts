import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TrainingEntry } from "@/types";
import { TrainingEntriesSection } from "./TrainingEntriesView";
import { MentorshipModule } from "./ProfileFieldsView";

const base = { titleOfTheProgram: "", nameOfTheFacultyCoordinator: "" };
const entries: TrainingEntry[] = [
  { ...base, type: "FDP", participatedOrConducted: "PARTICIPATED", titleOfTheProgram: "Emerging Trends", fromDate: "2026-06-30", toDate: "2026-07-04", duration: 5,
    nationalInternational: "NATIONAL", modeOfTheProgram: "OFFLINE", place: "Bhimavaram", certificateUrl: "https://x/c.pdf", remark: "Organised by APSCHE" },
  { ...base, type: "WORKSHOP", participatedOrConducted: "CONDUCTED", titleOfTheProgram: "Quality Mandate", nameOfTheFacultyCoordinator: "Dr A", fromDate: "2025-10-08", duration: 1,
    beneficiaries: "FACULTY", internalCount: 10, externalCount: 5, totalCount: 15, otherDetails: "One day event" },
  { ...base, type: "MOOC", titleOfTheProgram: "NPTEL Python", numberOfWeeks: 12 },
];
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

describe("TrainingEntriesSection", () => {
  const out = html(createElement(TrainingEntriesSection, { entries, ownerName: "Dr A" }));

  it("shows the overall and per-type counts", () => {
    expect(out).not.toContain("in total");
    for (const label of ["FDP", "Workshop", "NPTEL/MOOCs"]) expect(out).toContain(label);
    // The total is already shown at the top of the page, so there is no "All Programs" tile.
    expect(out).not.toContain("All Programs");
    // Types and figures with nothing to count are not shown.
    for (const absent of [">Certification<", ">Seminar<", ">Webinar<", ">International<", ">Hybrid<", ">Online<"]) expect(out).not.toContain(absent);
    expect(out).toContain("1 participated");
    expect(out).toContain("1 conducted");
    expect(out).toContain("With certificate");
  });

  it("lists newest first and keeps every field the old view showed", () => {
    expect(out.indexOf("Emerging Trends")).toBeLessThan(out.indexOf("Quality Mandate"));
    expect(out).toContain("30/06/2026 to 04/07/2026");
    expect(out).toContain("5 days");
    expect(out).toContain("12 weeks");
    for (const v of ["Bhimavaram", "Organised by APSCHE", "One day event", "Internal Count", "External Count", "Name of the Faculty / Coordinator", "Certificate"]) {
      expect(out).toContain(v);
    }
  });
});

describe("MentorshipModule", () => {
  it("shows the overview and a jump bar once there is more than one list", () => {
    const profile = { fdpsWorkshopsMoocsCertifications: entries, professionalMemberships: [{ body: "IEEE" }] } as never;
    const out = html(createElement(MentorshipModule, { profile, hideHeader: true }));
    expect(out).toContain("Jump to a list");
    expect(out).toContain("Professional Memberships (1)");
  });

  it("renders nothing extra when the profile is empty", () => {
    expect(html(createElement(MentorshipModule, { profile: {} as never, hideHeader: true }))).not.toContain("Overview");
  });
});
