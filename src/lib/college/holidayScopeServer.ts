import type { Firestore } from "firebase-admin/firestore";
import { cleanHolidayScope } from "@/lib/college/holidayScope";

/**
 * A holiday request's years / branches -> the fields to store: `{ years, departments }` when any were chosen,
 * `{}` for the whole college. Branches must be departments of the college (read only when some were sent).
 */
export async function readHolidayScope(
  db: Firestore,
  collegeId: string,
  body: { years?: unknown; departments?: unknown }
): Promise<{ ok: true; fields: { years?: number[]; departments?: string[] } } | { ok: false; error: string }> {
  const wantsBranches = Array.isArray(body.departments) && body.departments.length > 0;
  const names = wantsBranches
    ? (await db.collection("colleges").doc(collegeId).collection("departments").get()).docs
        .map((d) => d.data().name)
        .filter((n): n is string => typeof n === "string" && !!n.trim())
    : [];
  const scope = cleanHolidayScope(body, names);
  if (!scope.ok) return scope;
  return {
    ok: true,
    fields: {
      ...(scope.years.length ? { years: scope.years } : {}),
      ...(scope.departments.length ? { departments: scope.departments } : {}),
    },
  };
}
