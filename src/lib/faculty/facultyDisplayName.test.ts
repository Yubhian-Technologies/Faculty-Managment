import { describe, expect, it } from "vitest";
import { facultyDisplayName, normalizeNameTitle } from "./facultyDisplayName";
import { buildPersonalDetailsUpdate } from "@/lib/firestore/personalDetails";
import { personalPatchBody, personalRecordFromDoc } from "./personalRecord";

describe("facultyDisplayName", () => {
  it("is legalName when there's no honorific", () => {
    expect(facultyDisplayName({ legalName: "  ANITHA REDDY " })).toBe("ANITHA REDDY");
    expect(facultyDisplayName({ legalName: "Anitha  Reddy" })).toBe("ANITHA REDDY");
    expect(facultyDisplayName({ legalName: "Dr. Anitha Reddy" })).toBe("DR.ANITHA REDDY");
  });

  it("prefixes the admin-curated honorific when the record has one, as Honorific.Name", () => {
    expect(facultyDisplayName({ legalName: "ANITHA REDDY", honorific: "Dr." })).toBe("DR.ANITHA REDDY");
    expect(facultyDisplayName({ legalName: " ANITHA REDDY ", honorific: " Dr. " })).toBe("DR.ANITHA REDDY");
  });

  it("never doubles the period when the catalog entry already has one", () => {
    expect(facultyDisplayName({ legalName: "ANITHA REDDY", honorific: "Dr" })).toBe("DR.ANITHA REDDY");
    expect(facultyDisplayName({ legalName: "ANITHA REDDY", honorific: "Dr." })).toBe("DR.ANITHA REDDY");
  });

  it("shows the honorific in capitals as MR. / MRS. / DR.", () => {
    expect(facultyDisplayName({ legalName: "ANITHA REDDY", honorific: "MRS" })).toBe("MRS.ANITHA REDDY");
    expect(facultyDisplayName({ legalName: "ANITHA REDDY", honorific: "DR." })).toBe("DR.ANITHA REDDY");
    expect(facultyDisplayName({ legalName: "RAVI", honorific: "mr" })).toBe("MR.RAVI");
  });

  it("never prefixes an honorific onto a blank name", () => {
    expect(facultyDisplayName({ legalName: "", honorific: "Dr." })).toBe("");
    expect(facultyDisplayName({ honorific: "Dr." })).toBe("");
  });

  it("never falls back to the legacy `name` key or to nameAsPerPan", () => {
    // Extra keys are passed through an untyped record on purpose - that is what a raw Firestore doc looks like.
    const raw = { name: "Dr. Legacy Name", nameAsPerPan: "PAN NAME" } as Record<string, unknown>;
    expect(facultyDisplayName(raw as { legalName?: string })).toBe("");
  });

  it("handles missing records", () => {
    expect(facultyDisplayName(undefined)).toBe("");
    expect(facultyDisplayName(null)).toBe("");
  });
});

describe("nameAsPerPan (independent of legalName, like nameAsPerAadhar)", () => {
  it("is written by the shared personal-details builder only when sent", () => {
    expect(buildPersonalDetailsUpdate({ nameAsPerPan: "PRIYA NAIR" })).toMatchObject({ nameAsPerPan: "PRIYA NAIR" });
    expect("nameAsPerPan" in buildPersonalDetailsUpdate({ legalName: "PRIYA NAIR" })).toBe(false);
  });

  it("an explicit empty string clears it without touching legalName", () => {
    const out = buildPersonalDetailsUpdate({ nameAsPerPan: "" });
    expect(out.nameAsPerPan).toBe("");
    expect("legalName" in out).toBe(false);
  });

  it("round-trips through the Personal Details edit record and never derives from legalName", () => {
    const rec = personalRecordFromDoc({ legalName: "PRIYA NAIR" }) as Record<string, unknown>;
    expect(rec.nameAsPerPan).toBe("");
    const body = personalPatchBody(personalRecordFromDoc({ legalName: "A", nameAsPerPan: "B" }) as never);
    expect(body.nameAsPerPan).toBe("B");
    expect(body.legalName).toBe("A");
  });
});

describe("normalizeNameTitle", () => {
  it("fixes a leading title only", () => {
    expect(normalizeNameTitle("Mrs.ANITHA REDDY")).toBe("MRS.ANITHA REDDY");
    expect(normalizeNameTitle("DR. RAVI")).toBe("DR.RAVI");
    expect(normalizeNameTitle("MR RAVI")).toBe("MR RAVI");
    expect(normalizeNameTitle("MRINAL DAS")).toBe("MRINAL DAS");
  });
});
