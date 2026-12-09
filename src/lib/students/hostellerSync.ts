// "Hosteller Check" (College Office > Students > Import): a sheet of Regd. No + Yes/No is compared with what each
// student's record holds. Pure rules only - the route reads / writes Firestore.

export type HostellerOutcome =
  | "MATCH" //            the record already says what the file says
  | "MISMATCH" //         the record says the opposite
  | "NOT_SET" //          the record has no answer yet
  | "NOT_FOUND" //        no student with this Regd. No in the college
  | "AMBIGUOUS" //        more than one student holds this Regd. No
  | "BAD_ANSWER" //       the file's cell is not Yes / No
  | "BAD_ROLL" //         the row has no Regd. No
  | "DUPLICATE_IN_FILE"; // the Regd. No is on an earlier row

export interface HostellerRow { rowNumber: number; roll: string; answer: string }

/** Yes / No in the ways people type them. undefined = unreadable (never guessed). */
export function parseHostellerAnswer(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return undefined;
  const t = value.trim().toLowerCase();
  if (["yes", "y", "true", "hosteller", "hostler", "hostel"].includes(t)) return true;
  if (["no", "n", "false", "day scholar", "dayscholar", "day-scholar"].includes(t)) return false;
  return undefined;
}

/** What the student record holds: true / false, or null when nothing (or nothing readable) is stored. */
export function storedHosteller(value: unknown): boolean | null {
  const v = parseHostellerAnswer(value);
  return v === undefined ? null : v;
}

/** Decides one row once its student (if any) is known. `matches` = students holding that Regd. No. */
export function classifyHosteller(
  row: HostellerRow,
  matches: { id: string; hosteller: unknown }[],
  seenRolls: Set<string>
): { outcome: HostellerOutcome; answer: boolean | null; studentId?: string; db: boolean | null } {
  const roll = row.roll.trim().toUpperCase();
  const answer = parseHostellerAnswer(row.answer);
  const base = { answer: answer ?? null, db: null as boolean | null };
  if (!roll) return { ...base, outcome: "BAD_ROLL" };
  if (seenRolls.has(roll)) return { ...base, outcome: "DUPLICATE_IN_FILE" };
  seenRolls.add(roll);
  if (answer === undefined) return { ...base, outcome: "BAD_ANSWER" };
  if (matches.length === 0) return { ...base, outcome: "NOT_FOUND" };
  if (matches.length > 1) return { ...base, outcome: "AMBIGUOUS" };
  const db = storedHosteller(matches[0].hosteller);
  const studentId = matches[0].id;
  if (db === null) return { answer, db, studentId, outcome: "NOT_SET" };
  return { answer, db, studentId, outcome: db === answer ? "MATCH" : "MISMATCH" };
}

/** Rows the Update button writes: the record is empty or says the opposite. */
export const isUpdatable = (o: HostellerOutcome) => o === "MISMATCH" || o === "NOT_SET";
