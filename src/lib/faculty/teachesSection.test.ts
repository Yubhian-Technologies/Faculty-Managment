import { describe, expect, it } from "vitest";
import { teachesSection } from "./teachesSection";

type Row = { facultyId: string; sectionId?: string; isPast?: boolean };

function college(rows: Row[]) {
  return {
    collection: () => ({
      where: (_field: string, _op: string, ids: string[]) => ({
        get: async () => ({ docs: rows.filter((r) => ids.includes(r.facultyId)).map((r) => ({ data: () => r })) }),
      }),
    }),
  } as unknown as FirebaseFirestore.DocumentReference;
}

describe("teachesSection", () => {
  const me = ["uid1", "fac1"];

  it("allows a current assignment in the section", async () => {
    expect(await teachesSection(college([{ facultyId: "fac1", sectionId: "A" }]), "A", me)).toBe(true);
  });

  it("refuses a section they are not assigned to", async () => {
    expect(await teachesSection(college([{ facultyId: "fac1", sectionId: "B" }]), "A", me)).toBe(false);
  });

  it("refuses a past assignment", async () => {
    expect(await teachesSection(college([{ facultyId: "fac1", sectionId: "A", isPast: true }]), "A", me)).toBe(false);
  });

  it("refuses somebody else's assignment", async () => {
    expect(await teachesSection(college([{ facultyId: "fac2", sectionId: "A" }]), "A", me)).toBe(false);
  });

  it("refuses with no ids or no section, without querying", async () => {
    expect(await teachesSection(college([]), "A", [])).toBe(false);
    expect(await teachesSection(college([]), "", me)).toBe(false);
  });
});
