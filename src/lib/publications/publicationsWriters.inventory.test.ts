import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every place that WRITES a publication must keep its duplicate-lookup keys (identityKey / doiKey,
 * lib/publications/identityKeys.ts) right, or the indexed duplicate check would miss that record.
 *
 * Lists every non-test source file that names the `publications` collection and makes each one declare itself:
 * a WRITER (must call `keyFields(`), or READ ONLY. A new file naming the collection fails here until it is
 * classified - if it writes an identifying field (type, DOI, ISBN, ISSN, or the flat import fields), set the keys first.
 */

const ROOT = join(__dirname, "..", "..", "..");
const SRC = join(ROOT, "src");

/** Writes publications and sets the keys. */
const WRITERS = [
  "src/app/api/college/publications/route.ts", // create
  "src/app/api/college/publications/[id]/route.ts", // edit (owner / R&D); decision and delete do not change an identity
  "src/app/api/college/publications/import/route.ts", // bulk import
  "src/app/api/college/research-review/route.ts", // an R&D Coordinator's correction (reaches the collection through REVIEWABLE_MODULES)
];

/** Names the collection but never writes an identifying field. */
const READ_ONLY = [
  "src/lib/firestore/publications.ts", // a person's own + co-authored records
  "src/lib/monthlyReport/autoServer.ts", // the monthly report's points
  "src/lib/publications/duplicateLookup.ts", // the keyed reads
  "src/lib/publications/duplicateWarningServer.ts", // the whole-college read
  "src/lib/research/coordinatorReview.ts", // the module registry (collection names); the writer is research-review
];

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

const NAMES_COLLECTION = /collection\(\s*["']publications["']\s*\)|collection:\s*["']publications["']/;

describe("publications writers keep the duplicate-lookup keys", () => {
  const rel = (f: string) => relative(ROOT, f).replace(/\\/g, "/");
  const naming = sourceFiles(SRC).filter((f) => NAMES_COLLECTION.test(readFileSync(f, "utf8"))).map(rel);

  it("every file naming the collection is classified (a new one must be a writer that sets the keys, or read only)", () => {
    const known = new Set([...WRITERS, ...READ_ONLY]);
    expect(naming.filter((f) => !known.has(f)), "classify these in publicationsWriters.inventory.test.ts").toEqual([]);
  });

  it("every writer sets the keys with keyFields()", () => {
    for (const w of WRITERS) {
      expect(existsSync(join(ROOT, w)), `${w} exists`).toBe(true);
      expect(readFileSync(join(ROOT, w), "utf8"), `${w} must call keyFields(`).toMatch(/keyFields\(/);
    }
  });

  it("no read-only file writes the collection with .add / .set / .update / .delete", () => {
    for (const f of READ_ONLY) {
      const text = readFileSync(join(ROOT, f), "utf8");
      expect(text, `${f} must stay read only`).not.toMatch(/publications["']\)\s*\.(add|doc\([^)]*\)\s*\.(set|update|delete))\(/);
    }
  });

  it("the classified lists have no stale entries", () => {
    for (const f of [...WRITERS, ...READ_ONLY]) expect(existsSync(join(ROOT, f)), `${f} no longer exists - remove it from the lists`).toBe(true);
  });
});
