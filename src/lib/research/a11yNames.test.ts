import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FILTER_NAMES, rejectReasonLabel, removeAuthorLabel, removeConsultantLabel } from "@/lib/research/a11yNames";

const src = (p: string) => readFileSync(join(process.cwd(), "src", p), "utf8");

describe("names", () => {
  it("reject reason names the record and owner when known", () => {
    expect(rejectReasonLabel("Deep Learning for X", "Dr Rao")).toBe('Reason for rejecting "Deep Learning for X" by Dr Rao');
    expect(rejectReasonLabel(undefined, "Dr Rao")).toBe("Reason for rejecting by Dr Rao");
    expect(rejectReasonLabel("T")).toBe('Reason for rejecting "T"');
    expect(rejectReasonLabel()).toBe("Reason for rejection");
    expect(rejectReasonLabel(null, "  ", "sending back")).toBe("Reason for sending back");
    expect(rejectReasonLabel(undefined, "Dr Rao", "sending back")).toBe("Reason for sending back by Dr Rao");
  });
  it("trims, collapses whitespace, clips long titles, ignores non-strings", () => {
    expect(rejectReasonLabel("  A \n  B ")).toBe('Reason for rejecting "A B"');
    expect(rejectReasonLabel("x".repeat(200))).toContain("…");
    expect(rejectReasonLabel("x".repeat(200)).length).toBeLessThan(120);
    expect(rejectReasonLabel(42, {})).toBe("Reason for rejection");
  });
  it("remove buttons say which row (1-based) and who", () => {
    expect(removeAuthorLabel(0, "Asha Rao")).toBe("Remove author 1: Asha Rao");
    expect(removeAuthorLabel(2, "")).toBe("Remove author 3");
    expect(removeAuthorLabel(1, undefined)).toBe("Remove author 2");
    expect(removeConsultantLabel(1, "Ravi K")).toBe("Remove faculty consultant 2: Ravi K");
    expect(removeConsultantLabel(0)).toBe("Remove faculty consultant 1");
  });
  it("filter names", () => {
    expect(FILTER_NAMES.department).toBe("Filter by department");
    expect(FILTER_NAMES.name).toBe("Search faculty by name");
    expect(FILTER_NAMES.extra("Designation")).toBe("Filter by Designation");
    expect(FILTER_NAMES.extra("  ")).toBe("Filter by option");
  });
});

// The wiring: every place the audit named still carries its name (a later edit cannot silently drop it).
describe("wiring", () => {
  const modules = ["citation-metrics", "consultancy-projects", "discovery-innovation", "hackathons", "innovations", "phd-supervision",
    "publications", "research-profiles", "research-services", "seed-funding", "sponsored-projects"];
  it.each(modules)("%s reject dialog textarea is named", (m) => {
    const s = src(`app/(dashboard)/r-and-d/${m}/page.tsx`);
    const area = s.slice(s.indexOf("<Textarea"), s.indexOf("/>", s.indexOf("<Textarea")));
    expect(area).toContain("aria-label={rejectReasonLabel(");
    expect(area).toContain('aria-required="true"');
    expect(area).toContain("placeholder="); // the visible hint is kept
  });
  it("record-page and coordinator reason boxes are named", () => {
    const tag = (f: string) => { const t = src(f); const i = t.indexOf("<Textarea"); return t.slice(i, t.indexOf("/>", i)); };
    expect(tag("components/research/ReviewActions.tsx")).toContain("aria-label={rejectReasonLabel(noun, ownerName)}");
    expect(tag("components/research/CoordinatorReviewView.tsx")).toContain("aria-label={rejectReasonLabel(");
  });
  it("icon-only delete buttons are named by row", () => {
    expect(src("components/research/PublicationDetailsForm.tsx")).toContain("aria-label={removeAuthorLabel(i, author.name)}");
    expect(src("components/faculty/ConsultancyProjectsModuleView.tsx")).toContain("aria-label={removeConsultantLabel(i, r.name)}");
  });
  it("filter bar controls are named", () => {
    const s = src("components/research/ResearchFilterBar.tsx");
    expect(s).toContain("<SelectTrigger aria-label={FILTER_NAMES.department}>");
    expect(s).toContain("aria-label={FILTER_NAMES.name}");
    expect(s).toContain("<SelectTrigger aria-label={FILTER_NAMES.extra(f.label)}>");
  });
});
