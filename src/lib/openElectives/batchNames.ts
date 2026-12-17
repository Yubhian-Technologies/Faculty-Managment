// The names of the batches of one elective subject ("B1", "B2" ...): kept short, one spelling each.

export const MAX_BATCH_NAME = 20;

/** A clean batch name, or "" when it is empty or too long. */
export function cleanBatchName(value: unknown): string {
  const name = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  return name.length > 0 && name.length <= MAX_BATCH_NAME ? name : "";
}

/** True when `names` already holds `name` (any capitals). */
export const hasBatchName = (names: string[], name: string) => names.some((n) => n.toLowerCase() === name.toLowerCase());

/** The batches to offer: the ones made, plus any name students already carry; numbered names in numeric order. */
export function batchChoices(made: string[], inUse: string[]): string[] {
  const all = [...made];
  for (const n of inUse) if (n && !hasBatchName(all, n)) all.push(n);
  return all.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}
