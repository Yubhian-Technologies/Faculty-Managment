import { PERSONAL_KEY_RENAMES } from "@/lib/faculty/fieldRenames";
import { normalizeRatificationRecords } from "@/lib/faculty/ratificationHistory";
import { normalizePersonName } from "@/lib/names/personName";
import type { RatificationRecord } from "@/types";

// Shared field set for the personal/statutory details captured on FacultyMember
// and FMSUser records (Principal, Staff, Faculty add/edit forms).

export interface PersonalDetailsInput {
  gender?: string;
  dateOfBirth?: string;        // yyyy-mm-dd
  legalName?: string;
  nameAsPerAadhar?: string;
  nameAsPerPan?: string;       // Faculty only - independent of legalName, like nameAsPerAadhar
  fatherName?: string;
  motherName?: string;
  religion?: string;
  caste?: string;
  subCaste?: string;
  aadharNo?: string;
  panNo?: string;
  passportNo?: string;
  differentlyAbled?: boolean | null; // null = answer cleared (stored as null, read back as unset)
  differentlyAbledDetails?: string;
  bankAccountNumber?: string;
  ifscCode?: string;
  bankName?: string;
  bankBranch?: string;
  bankOtherDetails?: string;
  emergencyContactName?: string;
  emergencyContactRelation?: string;
  emergencyContactMobileNo?: string;
  ratificationStatus?: string;
  ratificationAttended?: boolean; // see lib/faculty/ratificationHistory.ts - written only when sent
  ratificationProceedingsNumber?: string;
  ratificationDate?: string;   // yyyy-mm-dd
  // Faculty-only multi-entry shape (see lib/faculty/ratificationHistory.ts) -
  // when sent, supersedes ratificationProceedingsNumber/ratificationDate above
  // (see buildPersonalDetailsUpdate). Every other caller (Supporting/Non-
  // Technical Staff, Users) never sends this key and keeps the flat pair.
  ratifications?: RatificationRecord[];
  maritalStatus?: string;
  spouseName?: string;
  numberOfChildren?: number;
  temporaryAddress?: string;
  permanentAddressSameAsTemporary?: boolean;
  permanentAddress?: string;
  bloodGroup?: string;
  motherTongue?: string;
  languagesKnown?: string[];
  height?: string; // "<feet>.<inches>" e.g. "5.7" = 5 ft 7 in - see FacultyMember.height in types/core.ts
  weightKg?: number;
  pfNumber?: string; // Provident Fund number - Faculty and Supporting/Non-Technical Staff alike
  uanNumber?: string; // Universal Account Number (EPFO) - Faculty and Supporting/Non-Technical Staff alike, shown right after PF Number
  esiNumber?: string; // ESI number - Supporting/Non-Technical Staff only (no equivalent field on FacultyMember)
}

// permanentAddress is deliberately NOT in this list - see the dedicated
// handling in buildPersonalDetailsUpdate below, which overrides it with
// temporaryAddress whenever permanentAddressSameAsTemporary is true rather than
// passing through whatever (if anything) the caller sent for it.
const STRING_FIELDS = [
  "gender", "legalName", "nameAsPerAadhar", "nameAsPerPan", "fatherName", "motherName", "religion", "caste", "subCaste", "aadharNo", "ratificationStatus",
  "ratificationProceedingsNumber",
  "passportNo", "differentlyAbledDetails", "bankAccountNumber", "bankName", "bankBranch", "bankOtherDetails",
  "emergencyContactName", "emergencyContactRelation", "emergencyContactMobileNo", "maritalStatus", "spouseName", "temporaryAddress", "bloodGroup",
  "motherTongue", "height", "pfNumber", "uanNumber", "esiNumber",
] as const;

// The manual Add/Edit forms only ever write "Ratified" or "Not Ratified"
// (PersonalDetailsFields.tsx's Select is restricted to those two values), but
// CSV import takes free text straight from a spreadsheet cell. Without this,
// import stored whatever the cell said verbatim - a college's "Approved"/
// "Pending" column showed up as-is on the faculty list (looking like a
// second, undocumented status) instead of collapsing to the same two values
// manual entry can ever produce. Recognizes common synonyms; anything else is
// left unset rather than guessed at (the caller should report it as dropped,
// same as an unparseable date - see faculty/import/route.ts's `dropped()`).
const NOT_RATIFIED_WORDS = new Set(["not ratified", "pending", "no", "awaiting", "in progress", "rejected"]);
const RATIFIED_WORDS = new Set(["ratified", "approved", "yes", "done", "complete", "completed"]);

// Every stored status that is not (yet) "Ratified" - the single Proceedings
// Number/Date pair is cleared when one of these is saved.
const NOT_RATIFIED_STATUSES = new Set(["Not Ratified", "Attended", "Not Yet Attended"]);

// The forms use Attended / Not Yet Attended and, once Attended, Ratified /
// Not Ratified (see lib/faculty/ratificationHistory.ts); "Not Ratified" and its
// synonyms keep importing as before.
export function normalizeRatificationStatus(raw: string | undefined): "Ratified" | "Attended" | "Not Yet Attended" | "Not Ratified" | undefined {
  const v = raw?.trim().toLowerCase().replace(/\s+/g, " ");
  if (!v) return undefined;
  // Checked before the generic "not" rule below - "not yet attended" contains "not".
  if (v === "attended") return "Attended";
  if (v === "not yet attended") return "Not Yet Attended";
  // Check the "not ratified" family first - "not approved" contains "approved"
  // and must resolve to Not Ratified, not Ratified.
  if (v.includes("not") || NOT_RATIFIED_WORDS.has(v)) return "Not Ratified";
  if (RATIFIED_WORDS.has(v)) return "Ratified";
  return undefined;
}

// Legacy key names a not-yet-updated client (or an old spreadsheet-import
// mapping) may still send. They are accepted on the way in but never written -
// buildPersonalDetailsUpdate only ever emits the new names. The new name wins
// when both are present.
const LEGACY_BODY_KEYS = PERSONAL_KEY_RENAMES;

// Builds a Firestore update/set fragment from whichever personal-detail keys are
// present on `body`. Only keys that were actually sent are included, so this is
// safe to spread into both create (full body) and PATCH (partial body) writes.
export function buildPersonalDetailsUpdate(rawBody: PersonalDetailsInput): Record<string, unknown> {
  const body = liftLegacyPersonalKeys(rawBody);
  const updates: Record<string, unknown> = {};
  for (const key of STRING_FIELDS) {
    if (body[key] !== undefined) updates[key] = body[key];
  }
  // Name-case standard (lib/names/personName.ts): Full Name (as per SSC) is stored upper case, single-spaced.
  if (typeof updates.legalName === "string") updates.legalName = normalizePersonName(updates.legalName);
  if (typeof body.ratificationAttended === "boolean") updates.ratificationAttended = body.ratificationAttended;
  if (body.panNo !== undefined) updates.panNo = body.panNo.toUpperCase();
  if (body.ifscCode !== undefined) updates.ifscCode = body.ifscCode.toUpperCase();
  if (body.dateOfBirth) updates.dateOfBirth = new Date(body.dateOfBirth);
  // Ratification Proceedings Number/Date only make sense once Ratified - the
  // instant this call sets ratificationStatus to literally "Not Ratified",
  // both are force-cleared here regardless of whatever the caller separately
  // sent for them, so a Ratified -> Not Ratified save can never leave a stale
  // Proceedings Number/Date in Firestore. Checked against "Not Ratified"
  // specifically (not just "isn't Ratified") - personalRecordFromDoc/
  // personalPatchBody always send ratificationStatus as "" for a legacy
  // record that never had one, and that blank/unset state must NOT be
  // treated as "Not Ratified" or every unrelated Personal Details save on
  // such a record would wipe a Proceedings Number/Date it never touched.
  // An empty string (rather than deleting the key) matches how every other
  // clearable field here is cleared, and is exactly what an unset
  // Ratification Date already reads back as everywhere it's displayed
  // (falsy -> "-").
  if (body.ratifications !== undefined) {
    // Faculty-only multi-entry shape - once a record sends this, it has moved
    // off the single Proceedings Number/Date pair below, so those legacy
    // fields are cleared to keep them from silently going stale (never read
    // once `ratifications` exists - see ratificationRecordsFromDoc).
    updates.ratifications = normalizeRatificationRecords(body.ratifications);
    updates.ratificationProceedingsNumber = "";
    updates.ratificationDate = "";
  } else if (body.ratificationStatus && body.ratificationStatus !== "Ratified" && NOT_RATIFIED_STATUSES.has(body.ratificationStatus)) {
    updates.ratificationProceedingsNumber = "";
    updates.ratificationDate = "";
  } else if (body.ratificationDate !== undefined) {
    // `!== undefined` (not truthy) so an explicit empty string - clearing the
    // date without necessarily touching ratificationStatus in this same call
    // - actually clears it instead of being silently dropped.
    updates.ratificationDate = body.ratificationDate ? new Date(body.ratificationDate) : "";
  }
  if (body.numberOfChildren !== undefined) updates.numberOfChildren = body.numberOfChildren;
  if (body.languagesKnown !== undefined) updates.languagesKnown = body.languagesKnown;
  if (body.weightKg !== undefined) updates.weightKg = body.weightKg;
  if (body.permanentAddressSameAsTemporary !== undefined) updates.permanentAddressSameAsTemporary = body.permanentAddressSameAsTemporary;
  if (body.differentlyAbled !== undefined) updates.differentlyAbled = body.differentlyAbled;
  // "Same as temporary" means exactly that - the permanent address is set to
  // whatever temporary address came in on the same call, not left blank and
  // not trusting a stray permanentAddress value the caller might also have
  // sent. Only applies when temporaryAddress is actually part of this call
  // (both a full manual-form save and a CSV import row always send both
  // together); a partial update that touches only the flag leaves the stored
  // address alone rather than guessing.
  if (body.permanentAddressSameAsTemporary === true && body.temporaryAddress !== undefined) {
    updates.permanentAddress = body.temporaryAddress;
  } else if (body.permanentAddress !== undefined) {
    updates.permanentAddress = body.permanentAddress;
  }
  return updates;
}

function liftLegacyPersonalKeys(body: PersonalDetailsInput): PersonalDetailsInput {
  const lifted: Record<string, unknown> = { ...body };
  for (const [oldKey, newKey] of Object.entries(LEGACY_BODY_KEYS)) {
    if (oldKey in lifted) {
      if (lifted[newKey] === undefined) lifted[newKey] = lifted[oldKey];
      delete lifted[oldKey];
    }
  }
  return lifted as PersonalDetailsInput;
}
