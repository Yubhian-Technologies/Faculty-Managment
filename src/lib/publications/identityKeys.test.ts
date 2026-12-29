import { describe, expect, it } from "vitest";
import { identityOf, normalizeDoi } from "./duplicateWarning";
import { keyFields, keysOfIdentifiers, keysOfStored, mergedKeySource } from "./identityKeys";
import { storedFromDoc } from "./storedPublication";

const DELETE = Symbol("delete");

describe("keysOfStored: the stored keys are exactly the matching rule's", () => {
  it("a journal's key is its ISSN + DOI, normalised the way the rule normalises them", () => {
    const k = keysOfStored({ details: { type: "JOURNAL", doi: "https://doi.org/10.1000/ABC", issnNumber: "1234-567x" } as never });
    expect(k.identityKey).toBe("JOURNAL|1234567X|10.1000/abc");
    expect(k.identityKey).toBe(identityOf({ type: "JOURNAL", doi: "10.1000/abc", issnNumber: "1234567X" })?.key);
    expect(k.doiKey).toBe("10.1000/abc");
  });

  it("a conference paper and a book chapter share one key space, a text book is its ISBN alone", () => {
    const a = keysOfStored({ details: { type: "CONFERENCE", doi: "10.1/x", isbnNumber: "978-0-306-40615-7" } as never });
    const b = keysOfStored({ details: { type: "BOOK_CHAPTER", doi: "10.1/x", isbnNumber: "9780306406157" } as never });
    expect(a.identityKey).toBe(b.identityKey);
    const t = keysOfStored({ details: { type: "TEXT_BOOK", isbnNumber: "9780306406157" } as never });
    expect(t).toEqual({ identityKey: "TEXT_BOOK|9780306406157", doiKey: null });
  });

  it("an incomplete pair has no identity key (nothing is compared), but a DOI still has its doiKey", () => {
    expect(keysOfStored({ details: { type: "JOURNAL", doi: "10.1/x" } as never })).toEqual({ identityKey: null, doiKey: "10.1/x" });
    expect(keysOfStored({ details: { type: "JOURNAL", issnNumber: "1234-5678" } as never })).toEqual({ identityKey: null, doiKey: null });
    expect(keysOfStored({})).toEqual({ identityKey: null, doiKey: null });
  });

  it("a bulk-imported record (no details) is read from its flat fields, like the duplicate check does", () => {
    const k = keysOfStored({ venueType: "Journal", isbnIssn: "1234-5678", driveLink: "https://doi.org/10.5555/Q1" });
    expect(k).toEqual({ identityKey: "JOURNAL|12345678|10.5555/q1", doiKey: "10.5555/q1" });
    expect(keysOfStored({ venueType: "Text Book", isbnIssn: "9780306406157" }).identityKey).toBe("TEXT_BOOK|9780306406157");
    // The sheet did not say what it is: no type, so nothing is compared (but the DOI is still found).
    expect(keysOfStored({ isbnIssn: "1234-5678", citation: "doi: 10.5555/q2" })).toEqual({ identityKey: null, doiKey: "10.5555/q2" });
  });

  it("agrees with the identifiers the duplicate check builds for the same record, for every shape", () => {
    const shapes = [
      { details: { type: "JOURNAL", doi: "10.1/a", issnNumber: "1111-2222" } },
      { details: { type: "TEXT_BOOK", isbnNumber: "9780306406157" } },
      { venueType: "Conference", isbnIssn: "9780306406157", driveLink: "10.2/b" },
      { title: "nothing identifying" },
    ] as never[];
    for (const data of shapes) {
      const seen = storedFromDoc("x", data)!;
      expect(keysOfIdentifiers(seen.details ?? {})).toEqual(keysOfStored(data));
    }
  });

  it("a REJECTED record is still keyed (the lookup, not the key, leaves it out)", () => {
    expect(keysOfStored({ status: "REJECTED", details: { type: "TEXT_BOOK", isbnNumber: "9780306406157" } } as never).identityKey).toBeTruthy();
    expect(storedFromDoc("x", { status: "REJECTED" })).toBeNull();
  });
});

describe("keyFields: what a writer stores", () => {
  const keys = { identityKey: "JOURNAL|1|2", doiKey: "2" };
  it("create: only the keys that exist", () => {
    expect(keyFields(keys)).toEqual({ identityKey: "JOURNAL|1|2", doiKey: "2" });
    expect(keyFields({ identityKey: null, doiKey: "2" })).toEqual({ doiKey: "2" });
    expect(keyFields({ identityKey: null, doiKey: null })).toEqual({});
  });
  it("update: a key that no longer applies is removed, not left stale", () => {
    expect(keyFields({ identityKey: null, doiKey: "2" }, DELETE)).toEqual({ identityKey: DELETE, doiKey: "2" });
    expect(keyFields({ identityKey: null, doiKey: null }, DELETE)).toEqual({ identityKey: DELETE, doiKey: DELETE });
  });
});

describe("mergedKeySource: the identity a record holds AFTER an edit", () => {
  const existing = { details: { type: "JOURNAL", doi: "10.1/old", issnNumber: "1111-2222" } } as never;
  it("takes new details when the edit carries them, else keeps the existing ones", () => {
    const edited = mergedKeySource(existing, { details: { type: "JOURNAL", doi: "10.1/new", issnNumber: "1111-2222" } });
    expect(keysOfStored(edited).doiKey).toBe("10.1/new");
    expect(keysOfStored(mergedKeySource(existing, { title: "just a title" })).doiKey).toBe("10.1/old");
  });
  it("a flat edit moves a bulk-imported record's key; a delete sentinel is ignored", () => {
    const flat = { venueType: "Journal", isbnIssn: "1234-5678", driveLink: "10.5555/a" };
    const after = mergedKeySource(flat, { driveLink: "https://doi.org/10.5555/B", isbnIssn: DELETE });
    expect(keysOfStored(after)).toEqual({ identityKey: "JOURNAL|12345678|10.5555/b", doiKey: "10.5555/b" });
  });
  it("normalizeDoi is the one normaliser", () => {
    expect(normalizeDoi("doi: 10.1/ABC")).toBe("10.1/abc");
  });
});
