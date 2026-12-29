import { describe, expect, it } from "vitest";
import {
  addToIdentityIndex, doiWarnings, duplicateRefusal, identityOf, indexByDoi, indexByIdentity, publicationWarnings,
  repeatWarningsByRecord, type Identifiers, type StoredPublication,
} from "./duplicateWarning";

// The HashMap index must change how fast the matches are found, never WHICH matches or in what order.
// A seeded generator makes colleges with deliberately few distinct identities, so collisions are common.

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

const TYPES = ["JOURNAL", "CONFERENCE", "BOOK_CHAPTER", "TEXT_BOOK", undefined] as const;

function college(seed: number, size: number): StoredPublication[] {
  const r = rng(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  const owners = ["u1", "u2", "u3", "u4"];
  return Array.from({ length: size }, (_, i): StoredPublication => {
    const type = pick(TYPES);
    const details: Identifiers = {
      type,
      doi: r() < 0.85 ? pick(["10.1/a", "https://doi.org/10.1/A", "10.1/b", "doi: 10.1/c", "10.2/d"]) : undefined,
      isbnNumber: pick(["9780306406157", "978-0-306-40615-7", "9781402894626", ""]),
      issnNumber: pick(["1111-2222", "11112222", "3333-4444", ""]),
    };
    const uid = pick(owners);
    return {
      id: `p${String(i).padStart(3, "0")}`, uid, title: `Paper ${i}`, ownerName: `Owner ${uid}`,
      internalAuthorUids: r() < 0.3 ? [pick(owners)] : [], details,
    };
  });
}

describe("indexed matching equals the filter it replaces", () => {
  it("publicationWarnings: same warnings, same order, with and without the index", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const c = college(seed, 60);
      const index = indexByIdentity(c);
      for (const incoming of c.slice(0, 25).map((p) => p.details as Identifiers)) {
        for (const profile of ["u1", "u3", "nobody"]) {
          for (const excludeId of [undefined, "p003", "p017"]) {
            expect(publicationWarnings(incoming, c, profile, { excludeId, index })).toEqual(publicationWarnings(incoming, c, profile, { excludeId }));
          }
        }
      }
    }
  });

  it("duplicateRefusal: same refusal, including the 'identity it already had is not re-judged' rule", () => {
    for (let seed = 100; seed < 130; seed++) {
      const c = college(seed, 50);
      const index = indexByIdentity(c);
      for (const p of c.slice(0, 20)) {
        const previous = c[(Number(p.id.slice(1)) + 7) % c.length].details;
        expect(duplicateRefusal(p.details as Identifiers, previous, c, "u2", { excludeId: p.id, index }))
          .toBe(duplicateRefusal(p.details as Identifiers, previous, c, "u2", { excludeId: p.id }));
        expect(duplicateRefusal(p.details as Identifiers, p.details, c, "u2", { index })).toBeNull();
      }
    }
  });

  it("doiWarnings: same warnings with the DOI index", () => {
    for (let seed = 200; seed < 230; seed++) {
      const c = college(seed, 50);
      const doiIndex = indexByDoi(c);
      for (const doi of ["10.1/a", "https://doi.org/10.1/B", "10.1/c", "10.2/d", "10.9/none", ""]) {
        for (const excludeId of [undefined, "p001", "p020"]) {
          expect(doiWarnings(doi, c, "u1", { excludeId, doiIndex })).toEqual(doiWarnings(doi, c, "u1", { excludeId }));
        }
      }
    }
  });

  it("repeatWarningsByRecord (the list's warnings) is unchanged by building the index inside it", () => {
    // The original, written out: every record judged by filtering the whole college.
    const naive = (c: StoredPublication[], pubs: StoredPublication[]) => {
      const keys = new Map(c.map((r) => [r.id, identityOf(r.details ?? {})?.key ?? null]));
      const out = new Map<string, string[]>();
      for (const p of pubs) {
        if (!p.uid || !p.details) continue;
        const w = publicationWarnings(p.details, c, p.uid, { excludeId: p.id, keys });
        if (w.length) out.set(p.id, w);
      }
      return out;
    };
    for (let seed = 300; seed < 340; seed++) {
      const c = college(seed, 70);
      const subset = c.filter((_, i) => i % 3 === 0);
      expect([...repeatWarningsByRecord(c, undefined, subset)]).toEqual([...naive(c, subset)]);
    }
  });

  it("a bulk import: rows judged against an index that grows as rows are accepted equal rows judged against the growing list", () => {
    for (let seed = 400; seed < 420; seed++) {
      const existing = college(seed, 30);
      const rows = college(seed + 1000, 40);
      const listA = [...existing];
      const listB = [...existing];
      const index = indexByIdentity(existing);
      for (const row of rows) {
        const plain = publicationWarnings(row.details as Identifiers, listA, row.uid as string);
        const indexed = publicationWarnings(row.details as Identifiers, listB, row.uid as string, { index });
        expect(indexed).toEqual(plain);
        if (plain.length === 0) {
          const accepted = { ...row, id: `row-${row.id}` };
          listA.push(accepted); listB.push(accepted); addToIdentityIndex(index, accepted);
        }
      }
    }
  });
});

describe("indexByIdentity", () => {
  it("groups records by identity, keeps their order, and leaves out records with no identity", () => {
    const c: StoredPublication[] = [
      { id: "a", details: { type: "TEXT_BOOK", isbnNumber: "9780306406157" } },
      { id: "b", details: { type: "TEXT_BOOK", isbnNumber: "978-0-306-40615-7" } },
      { id: "c", details: { type: "JOURNAL", doi: "10.1/x" } }, // no ISSN: no identity
      { id: "d", details: null },
    ];
    const index = indexByIdentity(c);
    expect([...index.keys()]).toEqual(["TEXT_BOOK|9780306406157"]);
    expect(index.get("TEXT_BOOK|9780306406157")?.map((r) => r.id)).toEqual(["a", "b"]);
  });
});
