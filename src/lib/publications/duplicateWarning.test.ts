import { describe, expect, it } from "vitest";
import { doiWarnings, duplicateRefusal, identifiersFromFlat, identityOf, normalizeDoi, normalizeIssn, publicationWarnings, repeatWarningsByRecord, type StoredPublication } from "./duplicateWarning";

describe("doiWarnings: the check made as soon as a DOI is fetched", () => {
  const college: StoredPublication[] = [
    { id: "a", uid: "u1", title: "Mine", ownerName: "Owner One", details: { type: "JOURNAL", doi: "10.1/x" } },
    { id: "b", uid: "u2", title: "Theirs", ownerName: "Owner Two", details: { doi: "https://doi.org/10.1/Y" } },
  ];

  it("finds a DOI on its own, however it was written and with no ISSN / ISBN", () => {
    expect(doiWarnings("doi.org/10.1/X", college, "u1")).toEqual([`DOI 10.1/x is already recorded on "Mine".`]);
    expect(doiWarnings("10.1/y", college, "u1")).toEqual([`This publication is already recorded by Owner Two as "Theirs" (same DOI).`]);
  });

  it("says nothing for a new DOI, a blank one, or the record being edited", () => {
    expect(doiWarnings("10.1/z", college, "u1")).toEqual([]);
    expect(doiWarnings("", college, "u1")).toEqual([]);
    expect(doiWarnings("10.1/x", college, "u1", { excludeId: "a" })).toEqual([]);
  });
});

describe("normalizeDoi", () => {
  it("reads the bare DOI out of every form the field receives", () => {
    for (const written of [
      "10.1109/SP.2009.33",
      "  10.1109/sp.2009.33  ",
      "https://doi.org/10.1109/SP.2009.33",
      "http://dx.doi.org/10.1109/sp.2009.33",
      "doi: 10.1109/SP.2009.33",
      "https://doi.org/10.1109/sp.2009.33/",
    ]) {
      expect(normalizeDoi(written)).toBe("10.1109/sp.2009.33");
    }
  });
  it("is empty for nothing", () => {
    expect(normalizeDoi(undefined)).toBe("");
  });
});

describe("normalizeIssn", () => {
  it("treats hyphens and case as formatting", () => {
    expect(normalizeIssn("1867-8211")).toBe("18678211");
    expect(normalizeIssn("2049-363x")).toBe("2049363X");
  });
});

describe("identityOf: what identifies a publication, by type", () => {
  it("a journal is its ISSN and DOI together", () => {
    expect(identityOf({ type: "JOURNAL", issnNumber: "1003-2169", doi: "10.1/a" })?.label).toBe("ISSN and DOI");
    // Either half alone identifies nothing.
    expect(identityOf({ type: "JOURNAL", issnNumber: "1003-2169" })).toBeNull();
    expect(identityOf({ type: "JOURNAL", doi: "10.1/a" })).toBeNull();
    // A journal is never judged on an ISBN.
    expect(identityOf({ type: "JOURNAL", isbnNumber: "9781003489436", doi: "10.1/a" })).toBeNull();
  });

  it("a conference paper or book chapter is its ISBN and DOI together", () => {
    for (const type of ["CONFERENCE", "BOOK_CHAPTER"] as const) {
      expect(identityOf({ type, isbnNumber: "978-1-003-48943-6", doi: "10.1/a" })?.label).toBe("ISBN and DOI");
      expect(identityOf({ type, isbnNumber: "978-1-003-48943-6" })).toBeNull();
      expect(identityOf({ type, doi: "10.1/a" })).toBeNull();
    }
  });

  it("a text book is its ISBN", () => {
    expect(identityOf({ type: "TEXT_BOOK", isbnNumber: "978-1-003-48943-6" })?.label).toBe("ISBN");
  });

  it("ignores formatting inside each value", () => {
    const a = identityOf({ type: "JOURNAL", issnNumber: "1003-2169", doi: "https://doi.org/10.1007/S11630" });
    const b = identityOf({ type: "JOURNAL", issnNumber: "10032169", doi: "10.1007/s11630" });
    expect(a?.key).toBe(b?.key);
  });
});

describe("publicationWarnings", () => {
  const journal = (id: string, uid: string, issn: string, doi: string, extra: Partial<StoredPublication> = {}): StoredPublication =>
    ({ id, uid, title: `Paper ${id}`, ownerName: `Owner ${uid}`, details: { type: "JOURNAL", issnNumber: issn, doi }, ...extra });

  it("warns when a journal's ISSN and DOI both match", () => {
    const college = [journal("a", "y", "1003-2169", "10.1/a")];
    expect(publicationWarnings({ type: "JOURNAL", issnNumber: "10032169", doi: "10.1/A" }, college, "y")).toEqual([
      'ISSN 10032169 and DOI 10.1/A are already recorded on "Paper a".',
    ]);
  });

  // A second paper in the same journal shares the ISSN but not the DOI.
  it("does not warn for the same ISSN with a different DOI", () => {
    const college = [journal("a", "y", "1003-2169", "10.1/a")];
    expect(publicationWarnings({ type: "JOURNAL", issnNumber: "1003-2169", doi: "10.1/b" }, college, "y")).toEqual([]);
  });

  it("does not warn for the same DOI with a different ISSN", () => {
    const college = [journal("a", "y", "1003-2169", "10.1/a")];
    expect(publicationWarnings({ type: "JOURNAL", issnNumber: "1867-8211", doi: "10.1/a" }, college, "y")).toEqual([]);
  });

  it("does not warn for a conference paper sharing only the proceedings ISBN", () => {
    const college: StoredPublication[] = [{ id: "c", uid: "y", title: "Other paper", details: { type: "CONFERENCE", isbnNumber: "9783031770807", doi: "10.1/c" } }];
    expect(publicationWarnings({ type: "CONFERENCE", isbnNumber: "978-3-031-77080-7", doi: "10.1/d" }, college, "y")).toEqual([]);
    expect(publicationWarnings({ type: "CONFERENCE", isbnNumber: "978-3-031-77080-7", doi: "10.1/c" }, college, "y")).toEqual([
      'ISBN 978-3-031-77080-7 and DOI 10.1/c are already recorded on "Other paper".',
    ]);
  });

  // X recorded the paper naming Y as co-author without linking Y, so it is
  // not on Y's profile - Y adding it again is still caught.
  it("warns Y when X already recorded it, linked as co-author or not", () => {
    const college = [journal("x1", "x", "1003-2169", "10.1/shared", { ownerName: "Faculty X", title: "A Shared Paper" })];
    expect(publicationWarnings({ type: "JOURNAL", issnNumber: "1003-2169", doi: "10.1/shared" }, college, "y")).toEqual([
      'This publication is already recorded by Faculty X as "A Shared Paper" (same ISSN and DOI).',
    ]);
  });

  it("says it once, as on the profile, when Y is linked as co-author", () => {
    const college = [journal("x1", "x", "1003-2169", "10.1/shared", { ownerName: "Faculty X", title: "A Shared Paper", internalAuthorUids: ["y"] })];
    expect(publicationWarnings({ type: "JOURNAL", issnNumber: "1003-2169", doi: "10.1/shared" }, college, "y")).toEqual([
      'ISSN 1003-2169 and DOI 10.1/shared are already recorded on "A Shared Paper", submitted by Faculty X.',
    ]);
  });

  it("never warns a record about itself", () => {
    const college = [journal("a", "y", "1003-2169", "10.1/a")];
    expect(publicationWarnings({ type: "JOURNAL", issnNumber: "1003-2169", doi: "10.1/a" }, college, "y", { excludeId: "a" })).toEqual([]);
  });

  it("uses 'is' for a text book's single ISBN", () => {
    const college: StoredPublication[] = [{ id: "t", uid: "y", title: "My Book", details: { type: "TEXT_BOOK", isbnNumber: "9781003489436" } }];
    expect(publicationWarnings({ type: "TEXT_BOOK", isbnNumber: "978-1-003-48943-6" }, college, "y")).toEqual([
      'ISBN 978-1-003-48943-6 is already recorded on "My Book".',
    ]);
  });
});

describe("repeatWarningsByRecord (records already stored)", () => {
  // siva-shaped: DS holds the same journal paper four times; another person
  // holds a fifth copy; a sixth record is a different paper in the same journal.
  const rec = (id: string, uid: string, doi: string): StoredPublication =>
    ({ id, uid, title: "CFD Study", ownerName: uid.toUpperCase(), details: { type: "JOURNAL", issnNumber: "1003-2169", doi } });
  const college = [
    rec("c1", "ds", "10.1007/s11630"), rec("c2", "ds", "https://doi.org/10.1007/S11630"),
    rec("c3", "ds", "10.1007/s11630"), rec("c4", "ds", "10.1007/s11630"),
    rec("o", "rajesh", "10.1007/s11630"),
    rec("diff", "ds", "10.1007/another-paper"),
  ];

  it("flags every copy, on the profile and elsewhere, but not a different paper in the same journal", () => {
    const map = repeatWarningsByRecord(college);
    for (const id of ["c1", "c2", "c3", "c4"]) {
      expect(map.get(id)).toEqual([
        expect.stringMatching(/are already recorded on "CFD Study" and 2 more\.$/),
        'This publication is already recorded by RAJESH as "CFD Study" (same ISSN and DOI).',
      ]);
    }
    expect(map.get("o")).toEqual(['This publication is already recorded by DS as "CFD Study" (same ISSN and DOI) and 3 more.']);
    expect(map.has("diff")).toBe(false);
  });
});

describe("duplicateRefusal: a save that would add a duplicate", () => {
  const stored: StoredPublication[] = [
    { id: "x1", uid: "x", ownerName: "Faculty X", title: "A Shared Paper", details: { type: "JOURNAL", issnNumber: "1003-2169", doi: "10.1/shared" } },
  ];
  const same = { type: "JOURNAL", issnNumber: "10032169", doi: "https://doi.org/10.1/SHARED" };

  it("refuses a new record that matches one already recorded, by anyone", () => {
    expect(duplicateRefusal(same, undefined, stored, "y")).toBe(
      'This publication is already recorded by Faculty X as "A Shared Paper" (same ISSN and DOI).'
    );
  });

  it("allows a different paper in the same journal", () => {
    expect(duplicateRefusal({ ...same, doi: "10.1/another" }, undefined, stored, "y")).toBeNull();
  });

  it("allows a record whose pair is incomplete", () => {
    expect(duplicateRefusal({ type: "JOURNAL", issnNumber: "1003-2169" }, undefined, stored, "y")).toBeNull();
    expect(duplicateRefusal({ type: "JOURNAL", doi: "10.1/shared" }, undefined, stored, "y")).toBeNull();
  });

  // The record IS an old duplicate: correcting something else on it must work.
  it("never re-judges a pair the record already held", () => {
    const before = { type: "JOURNAL", issnNumber: "1003-2169", doi: "10.1/shared" };
    expect(duplicateRefusal(same, before, stored, "y", { excludeId: "y1" })).toBeNull();
  });

  it("refuses an edit that CHANGES the pair into a recorded one", () => {
    const before = { type: "JOURNAL", issnNumber: "1003-2169", doi: "10.1/old" };
    expect(duplicateRefusal(same, before, stored, "y", { excludeId: "y1" })).toContain("already recorded by Faculty X");
  });

  it("never refuses a record against itself", () => {
    expect(duplicateRefusal(same, undefined, stored, "x", { excludeId: "x1" })).toBeNull();
  });
});

describe("identifiersFromFlat: records made by the bulk import", () => {
  it("reads the type, DOI and ISSN a journal row carries", () => {
    expect(identifiersFromFlat({
      venueType: "Journal", isbnIssn: "1003-2169",
      driveLink: "https://doi.org/10.1007/s11630-022-1636-3", citation: "A, \"T\", J, 2022.",
    })).toEqual({ type: "JOURNAL", doi: "10.1007/s11630-022-1636-3", issnNumber: "1003-2169" });
  });

  it("reads a conference or chapter row's code as an ISBN, taking the DOI from the citation when there is no link", () => {
    const got = identifiersFromFlat({
      venueType: "Book Chapter", isbnIssn: "978-1-003-48943-6",
      citation: "A, \"T\", Book, 2026, doi: https://doi.org/10.26782/jmcms.2026.07.00015.",
    });
    expect(got).toEqual({ type: "BOOK_CHAPTER", doi: "10.26782/jmcms.2026.07.00015", isbnNumber: "978-1-003-48943-6" });
    expect(identifiersFromFlat({ venueType: "International Conference" }).type).toBe("CONFERENCE");
    expect(identifiersFromFlat({ venueType: "Text Book" }).type).toBe("TEXT_BOOK");
  });

  it("gives no type - so nothing is compared - when the sheet does not say", () => {
    const got = identifiersFromFlat({ isbnIssn: "1003-2169", driveLink: "https://doi.org/10.1/a" });
    expect(got.type).toBeUndefined();
    expect(identityOf(got)).toBeNull();
  });

  it("makes an import row match the record it duplicates, whichever way it was entered", () => {
    const fromForm: StoredPublication = {
      id: "f", uid: "x", ownerName: "Faculty X", title: "Entered By Form",
      details: { type: "JOURNAL", issnNumber: "10032169", doi: "10.1007/s11630-022-1636-3" },
    };
    const row = identifiersFromFlat({ venueType: "Journal", isbnIssn: "1003-2169", driveLink: "https://doi.org/10.1007/S11630-022-1636-3" });
    expect(publicationWarnings(row, [fromForm], "y")).toEqual([
      'This publication is already recorded by Faculty X as "Entered By Form" (same ISSN and DOI).',
    ]);
  });
});
