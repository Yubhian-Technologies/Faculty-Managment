import type { UnitPerson, UnitRequestStatus } from "@/types/functionalUnit";

export async function fuApi<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const r = await fetch(url, { method, headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error || "Unable to complete the request. Try again; if it continues, contact the administrator.");
  return d as T;
}

/** "Ravi · E123 · CSE · VWU" / "Anil · 26BV1A0501 · CSE II-A · VWU". */
export function personLine(p: UnitPerson): string {
  const id = p.kind === "FACULTY" ? p.employeeId : p.rollNumber;
  const where = p.kind === "STUDENT" && p.year ? `${p.department} ${["", "I", "II", "III", "IV", "V"][p.year] ?? p.year}${p.section ? `-${p.section}` : ""}` : p.department;
  return [p.name, id, where, p.collegeName].filter(Boolean).join(" · ");
}

export function statusText(s: UnitRequestStatus): string {
  switch (s) {
    case "PENDING_HOD": return "With the HOD";
    case "PENDING_PRINCIPAL": return "With the Principal / Vice Principal";
    case "APPROVED": return "Approved";
    case "REJECTED": return "Rejected";
    default: return "Withdrawn";
  }
}
