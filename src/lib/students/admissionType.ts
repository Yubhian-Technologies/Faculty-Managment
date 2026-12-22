// One name per admission type, wherever a value is saved. No imports: scripts/normalise-admission-types.mjs loads this too.

/** CONV / CONVENER -> Convenor, MGMT / CAT-B -> Management, SPOT, Lateral; anything else is kept as typed. */
export function admissionTypeOf(v: string | undefined): string {
  const s = String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!s) return "";
  if (s.startsWith("CONV")) return "Convenor";
  if (s.startsWith("MANAG") || s.startsWith("CATB") || s === "BCAT" || s === "MGMT" || s === "MQ" || s === "NRI") return "Management";
  if (s.startsWith("SPOT")) return "Spot Admission";
  if (s.startsWith("LATERAL") || s === "LE") return "Lateral Entry";
  return String(v).trim();
}
