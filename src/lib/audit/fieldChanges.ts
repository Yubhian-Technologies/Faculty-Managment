// The `changes` of an edit's audit entry: what each changed field held before and holds now.

// Identity, bank and statutory numbers are never copied into the audit log - only the fact that they changed.
const SENSITIVE = new Set([
  "aadharNo", "panNo", "passportNo", "passportNumber", "bankAccountNumber", "ifscCode", "bankName", "bankBranch",
  "bankOtherDetails", "pfNumber", "uanNumber", "esiNumber",
]);
// Long nested profiles are recorded by section name.
const PROFILE_PREFIXES = ["academicProfile", "technicalProfile", "supportingStaffProfile"];

export type FieldChange = "changed" | { from: unknown; to: unknown };

function plain(value: unknown): unknown {
  if (value === undefined || value === null || value === "") return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const toDate = (value as { toDate?: () => Date }).toDate;
  if (typeof toDate === "function") return toDate.call(value).toISOString().slice(0, 10);
  return value;
}

export function fieldChanges(
  before: Record<string, unknown>,
  updates: Record<string, unknown>
): Record<string, FieldChange> {
  const out: Record<string, FieldChange> = {};
  for (const [key, value] of Object.entries(updates)) {
    if (key === "updatedAt") continue;
    const profile = PROFILE_PREFIXES.find((p) => key === p || key.startsWith(`${p}.`));
    if (profile) {
      const section = key === profile ? profile : key.split(".").slice(0, 2).join(".");
      const stored = key.split(".").reduce<unknown>((at, part) => (at as Record<string, unknown> | undefined)?.[part], before);
      if (JSON.stringify(plain(stored)) !== JSON.stringify(plain(value))) out[section] = "changed";
      continue;
    }
    const from = plain(before[key]);
    const to = plain(value);
    if (JSON.stringify(from) === JSON.stringify(to)) continue;
    const nested = (from !== null && typeof from === "object") || (to !== null && typeof to === "object");
    out[key] = SENSITIVE.has(key) || nested ? "changed" : { from, to };
  }
  return out;
}
