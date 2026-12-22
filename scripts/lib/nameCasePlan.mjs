// Plans the name-case standardisation of ONE college (read-only: it only reads Firestore and returns what would change).
// Uses the app's own rules (src/lib/names/personName.ts, loaded with Node's native type stripping) so the script, the
// routes and the tests can never disagree.
import { formatNameWithTitle, normalizeNameAndTitle, normalizePersonName, normalizeTitle } from "../../src/lib/names/personName.ts";

const squash = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

/**
 * Returns { changes: [{ path, field, before, after, note }], authNames: [{ uid, before, after }] }.
 * A change is listed only when the stored value differs from the standard form, so a second run finds nothing (idempotent).
 * Never planned: ids, registration numbers, mobiles, emails, logins, and the historical copies (attendance, timetable,
 * leave, teaching assignments ...).
 */
export async function planCollege(db, collegeId) {
  const college = db.collection("colleges").doc(collegeId);
  const changes = [];
  const authNames = new Map(); // uid -> { before, after }
  const push = (ref, field, before, after, note = {}) => { if ((before ?? "") !== after) changes.push({ path: ref.path, field, before: before ?? null, after, ...note }); };

  // --- sources: faculty, students, staff, candidates --------------------------------------------------------------
  const nameByUid = new Map(); // login uid -> the standard name its login should carry

  const faculty = await college.collection("facultyMembers").get();
  for (const d of faculty.docs) {
    const x = d.data();
    const hadName = squash(x.legalName);
    const { name, title } = normalizeNameAndTitle(x.legalName, x.honorific);
    if (hadName) push(d.ref, "legalName", x.legalName, name, { employeeId: x.employeeId });
    if (title) push(d.ref, "honorific", x.honorific, title, { employeeId: x.employeeId });
    for (const f of ["displayName", "displaySurname"]) if (typeof x[f] === "string" && x[f]) push(d.ref, f, x[f], x[f].toUpperCase());
    if (x.userUid && name) nameByUid.set(x.userUid, formatNameWithTitle(name, title));
  }

  const students = await college.collection("students").get();
  const registryWrites = [];
  for (const d of students.docs) {
    const x = d.data();
    if (!squash(x.name)) continue;
    const name = normalizePersonName(x.name);
    push(d.ref, "name", x.name, name, { rollNumber: x.rollNumber });
    if (x.uid) nameByUid.set(x.uid, name);
    if (x.rollNumber && name !== x.name) registryWrites.push({ roll: x.rollNumber, uid: x.uid, name, studentId: d.id });
  }

  const staff = await college.collection("supportingStaff").get();
  for (const d of staff.docs) {
    const x = d.data();
    if (!squash(x.legalName)) continue;
    const name = formatNameWithTitle(x.legalName); // staff have no title field: a title stays in front ("MR.NAME")
    push(d.ref, "legalName", x.legalName, name, { employeeId: x.employeeId });
    if (x.userUid) nameByUid.set(x.userUid, name);
  }

  const candidates = await college.collection("candidates").get();
  for (const d of candidates.docs) {
    const x = d.data();
    if (squash(x.name)) push(d.ref, "name", x.name, formatNameWithTitle(x.name));
  }

  // --- the login copies: users/{uid}.name (+ systemUsers/{uid}.name, + the Firebase Auth display name) --------------
  const users = await college.collection("users").get();
  const wants = new Map();
  for (const d of users.docs) {
    const x = d.data();
    if (!squash(x.name)) continue;
    const want = nameByUid.get(d.id) ?? formatNameWithTitle(x.name);
    wants.set(d.id, want);
    push(d.ref, "name", x.name, want, { role: x.role, linkedSource: nameByUid.has(d.id) });
    if (want !== x.name) authNames.set(d.id, { after: want });
  }
  // The mirror in systemUsers/{uid}, read in batches (one round trip per 300 documents, not one per login).
  const sysRefs = [...wants.keys()].map((uid) => db.collection("systemUsers").doc(uid));
  for (let i = 0; i < sysRefs.length; i += 300) {
    for (const sys of await db.getAll(...sysRefs.slice(i, i + 300))) {
      if (sys.exists && sys.get("collegeId") === collegeId && squash(sys.get("name"))) push(sys.ref, "name", sys.get("name"), wants.get(sys.id));
    }
  }

  // --- the college's honorific catalog ------------------------------------------------------------------------------
  const honorifics = await college.collection("honorifics").get();
  for (const d of honorifics.docs) {
    const n = d.get("name");
    if (typeof n === "string" && n.trim()) push(d.ref, "name", n, normalizeTitle(n));
  }

  // --- the global roll registry's copy of a student's name (only for students whose name changes) -------------------
  if (registryWrites.length) {
    const wanted = new Map(registryWrites.map((w) => [w.studentId, w.name]));
    const snap = await db.collection("studentUsernames").where("collegeId", "==", collegeId).get();
    for (const r of snap.docs) {
      const after = wanted.get(r.get("studentDocId"));
      if (after) push(r.ref, "name", r.get("name"), after, { registry: true });
    }
  }

  return { changes, authNames: [...authNames].map(([uid, v]) => ({ uid, ...v })) };
}
