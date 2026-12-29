import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { getInChunks } from "@/lib/firestore/inQuery";

// Two faculty members of a college with one Mobile No: told, never refused (a shared family number is allowed).

export interface MobileHolder {
  id: string;
  name: string;
  employeeId: string;
}

/** Every faculty record of the college holding each of these numbers. One `in` query per 30 numbers. */
export async function findMobileHolders(
  db: FirebaseFirestore.Firestore,
  collegeId: string,
  numbers: readonly string[]
): Promise<Map<string, MobileHolder[]>> {
  const faculty = db.collection("colleges").doc(collegeId).collection("facultyMembers");
  const docs = await getInChunks(numbers.filter(Boolean), (chunk) => faculty.where("mobileNo", "in", chunk));
  const out = new Map<string, MobileHolder[]>();
  for (const doc of docs) {
    const data = doc.data() as { mobileNo?: string; legalName?: string; honorific?: string; employeeId?: string };
    if (!data.mobileNo) continue;
    const holder = {
      id: doc.id,
      name: facultyDisplayName({ legalName: data.legalName ?? "", honorific: data.honorific }),
      employeeId: data.employeeId ?? "",
    };
    out.set(data.mobileNo, [...(out.get(data.mobileNo) ?? []), holder]);
  }
  return out;
}

export function mobileDuplicateWarning(holder: MobileHolder): string {
  const who = holder.employeeId ? `${holder.name} (Employee ID ${holder.employeeId})` : holder.name;
  return `This Mobile No is also on ${who}.`;
}

/**
 * The warnings for one saved record (`selfId`). Never fails the request: the record is already saved by the time this is
 * read, so a failed lookup only means no warning.
 */
export async function mobileWarnings(
  db: FirebaseFirestore.Firestore,
  collegeId: string,
  mobileNo: string | undefined,
  selfId: string
): Promise<string[]> {
  if (!mobileNo) return [];
  try {
    const holders = (await findMobileHolders(db, collegeId, [mobileNo])).get(mobileNo) ?? [];
    return holders.filter((h) => h.id !== selfId).map(mobileDuplicateWarning);
  } catch (err) {
    console.error("[faculty mobile duplicate check]", err);
    return [];
  }
}

export interface ImportMobileRow {
  row: number;
  employeeId: string;
  mobileNo: string;
  /** The record id the row is saved under. */
  id: string;
}

/** The same warnings for the rows of one import that were saved, repeats inside the file included. */
export async function importMobileWarnings(
  db: FirebaseFirestore.Firestore,
  collegeId: string,
  rows: readonly ImportMobileRow[],
  failedRows: ReadonlySet<number>
): Promise<{ row: number; employeeId: string; warning: string }[]> {
  const saved = rows.filter((r) => r.mobileNo && !failedRows.has(r.row));
  if (saved.length === 0) return [];
  try {
    const holders = await findMobileHolders(db, collegeId, saved.map((r) => r.mobileNo));
    return saved.flatMap((r) =>
      (holders.get(r.mobileNo) ?? [])
        .filter((h) => h.id !== r.id)
        .map((h) => ({ row: r.row, employeeId: r.employeeId, warning: mobileDuplicateWarning(h) }))
    );
  } catch (err) {
    console.error("[faculty mobile duplicate check]", err);
    return [];
  }
}
