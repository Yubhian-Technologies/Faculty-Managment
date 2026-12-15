// Firestore refuses a document id that looks like `__something__` (reserved) and "." / "..": reading, writing or
// querying such an id throws INVALID_ARGUMENT ("Resource id ... is invalid because it is reserved") and the whole
// request fails. Ids that come from our own data (a subject id on a teaching assignment or a timetable slot) are
// normally real document ids, but a stored value that is not one must be left out of a lookup, never sent to Firestore.

export const isReservedDocId = (id: string): boolean => /^__.*__$/.test(id) || id === "." || id === "..";

/** The ids that can be looked up; a reserved or empty id is dropped (it can name no document). */
export const usableDocIds = (ids: Iterable<string | null | undefined>): string[] => {
  const out: string[] = [];
  for (const id of ids) if (typeof id === "string" && id && !isReservedDocId(id)) out.push(id);
  return out;
};
