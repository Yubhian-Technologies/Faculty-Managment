// Every faculty / supporting staff Employee ID, grouped the way the uniqueness rule reads it
// (src/lib/firestore/employeeIdKeys.ts): per college for both, and across colleges for faculty.
export const normalizeEmployeeId = (raw) => String(raw ?? "").trim().toLowerCase();
export const describe = (h) => `${h.collegeId}/${h.collection}/${h.id} ${h.name}`;

export async function employeeIdGroups(db) {
  const byCollege = new Map();
  const facultyEverywhere = new Map();
  const add = (map, key, holder) => map.set(key, [...(map.get(key) ?? []), holder]);
  for (const college of await db.collection("colleges").listDocuments()) {
    for (const collection of ["facultyMembers", "supportingStaff"]) {
      const snap = await college.collection(collection).select("employeeId", "legalName", "name", "nameAsPerPan").get();
      for (const d of snap.docs) {
        const id = normalizeEmployeeId(d.get("employeeId"));
        if (!id) continue;
        const holder = {
          collegeId: college.id, collection, id: d.id, employeeId: String(d.get("employeeId")).trim(),
          name: String(d.get("legalName") ?? d.get("name") ?? d.get("nameAsPerPan") ?? "").trim(),
        };
        add(byCollege, `${college.id}|${id}`, holder);
        if (collection === "facultyMembers") add(facultyEverywhere, id, holder);
      }
    }
  }
  return { byCollege, facultyEverywhere };
}
