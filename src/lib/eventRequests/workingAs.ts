// A login that holds several approving roles (HOD and Principal) decides each stage in the matching "Working as" role,
// so it has to switch role between stages. Pure so it can be tested; the server still decides by the roles held.

const HOD_KEYS = (k: string) => k === "HOD" || k.startsWith("HOD:");
const PRINCIPAL_KEYS = new Set(["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_ADMIN"]);
const stageMatches = (stage: string | undefined, key: string) =>
  stage === "HOD" ? HOD_KEYS(key) : stage === "PRINCIPAL" ? PRINCIPAL_KEYS.has(key) : true;

/** May the viewer decide a request waiting at `stage` while working as `active`? Only one approving role held = always. */
export function canDecideAsActiveRole(stage: string | undefined, active: string | null, contextKeys: readonly string[]): boolean {
  const approving = contextKeys.filter((k) => HOD_KEYS(k) || PRINCIPAL_KEYS.has(k));
  if (approving.length <= 1 || !active) return true;
  return stageMatches(stage, active);
}
