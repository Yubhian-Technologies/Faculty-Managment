// A College Admin may decide anything the Principal or Vice Principal decides ("Working as" > Principal /
// Vice Principal), so no approval waits on a person who isn't there. Every such decision is saved under the
// admin's own login AND reads "<name> (College Admin)" wherever the decider's name is shown or audited, so it
// is never mistaken for the Principal's own.

export const COLLEGE_ADMIN_TAG = "(College Admin)";

/** The decider's name as saved: "<name> (College Admin)" for a College Admin login, else unchanged. */
export function actingName(session: { realRole?: string | null }, name: string | null | undefined): string {
  const n = String(name ?? "").trim();
  if (session.realRole !== "COLLEGE_ADMIN") return n;
  if (n.endsWith(COLLEGE_ADMIN_TAG)) return n;
  return n ? `${n} ${COLLEGE_ADMIN_TAG}` : "College Admin";
}
