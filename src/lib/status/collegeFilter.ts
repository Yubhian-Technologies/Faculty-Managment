// The status page shows two colleges only: VIT and VWU. A college is matched by its name (or its document id),
// since a college record has no short code - "VIT" / "VWU" as a word, or the full name.
const SHOWN: { tag: string; test: RegExp }[] = [
  { tag: "VIT", test: /\bVIT\b|vishnu\s+institute\s+of\s+technology/i },
  { tag: "VWU", test: /\bVWU\b|vishnu\s+women/i },
];

/** "VIT" / "VWU" for a college the status page shows, else null. */
export function statusCollegeTag(name: string | undefined, id: string): "VIT" | "VWU" | null {
  for (const s of SHOWN) if (s.test.test(name ?? "") || s.test.test(id)) return s.tag as "VIT" | "VWU";
  return null;
}

export const isStatusCollege = (name: string | undefined, id: string) => statusCollegeTag(name, id) !== null;
