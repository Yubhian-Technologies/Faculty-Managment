// College Office > Students > Import > Upload photos: a folder of photos named by Regd. No. Pure rules here; the
// routes are api/college/students/photos/{match,upload}.

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
/** Stored photos are this wide (3:4 passport photos come out about 400 x 530, 20-40 KB). */
export const PHOTO_WIDTH = 400;

/** The Regd. No a file name stands for: the name without its extension, spaces and a " (1)" copy suffix, upper-case. */
export function rollFromFileName(name: string): string {
  return name.replace(/\.[^.]+$/, "").replace(/\s*\(\d+\)\s*$/, "").replace(/\s+/g, "").toUpperCase();
}

/** Look-alike spellings of a Regd. No to try when it matches nobody: a letter I / O / l typed for the digit 1 / 0
 *  (e.g. 26BVIA03006 for 26BV1A03006). Each look-alike is swapped one at a time; the name itself is not included. */
export function lookAlikeRolls(roll: string): string[] {
  const swap: Record<string, string> = { I: "1", L: "1", O: "0" };
  const out = new Set<string>();
  for (let i = 0; i < roll.length; i++) {
    const to = swap[roll[i]];
    if (to) out.add(roll.slice(0, i) + to + roll.slice(i + 1));
  }
  const all = roll.replace(/[ILO]/g, (c) => swap[c]);
  if (all !== roll) out.add(all);
  return [...out];
}

export type PhotoMatch =
  | { name: string; roll: string; status: "MATCHED"; studentId: string; studentName: string; branch: string; year: number | null; section: string; hasPhoto: boolean; correctedFrom?: string }
  | { name: string; roll: string; status: "NO_STUDENT" | "SEVERAL_STUDENTS" | "REPEATED_FILE" };
