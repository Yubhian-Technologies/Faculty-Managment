// Links one faculty member to publications where they were saved as an External author, so those
// records show in their publications. Only the records named with --ids are touched, and in each only
// an External author whose name is the same words as the faculty record's name.
//
//   node scripts/link-publication-author.mjs --college <id> --employee <Employee ID> --ids <id,id>
//   ...add --apply to write. Without it nothing is changed (dry run).
//
// The record's status is left as it is: only the author's attribution changes.

import { readFileSync } from "node:fs";
import { initializeApp, cert } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

const env = Object.fromEntries(
  readFileSync(new URL("../.env", import.meta.url), "utf8")
    .split(/\r?\n/)
    .map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")]),
);
initializeApp({
  credential: cert({
    projectId: env.FIREBASE_ADMIN_PROJECT_ID,
    clientEmail: env.FIREBASE_ADMIN_CLIENT_EMAIL,
    privateKey: env.FIREBASE_ADMIN_PRIVATE_KEY.replace(/\\n/g, "\n"),
  }),
});

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
};
const collegeId = arg("college");
const employeeId = arg("employee");
const ids = (arg("ids") ?? "").split(",").filter(Boolean);
const apply = process.argv.includes("--apply");
if (!collegeId || !employeeId || ids.length === 0) {
  console.error("Usage: --college <id> --employee <Employee ID> --ids <id,id> [--apply]");
  process.exit(1);
}

const TITLES = new Set(["dr", "mr", "mrs", "ms", "miss", "prof", "professor", "sri", "smt", "shri"]);
const nameKey = (s) => (s ?? "").toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/)
  .filter((w) => w && !TITLES.has(w)).sort().join(" ");

const db = getFirestore();
const college = db.collection("colleges").doc(collegeId);
const collegeName = (await college.get()).data()?.name ?? "";
const found = await college.collection("facultyMembers").where("employeeId", "==", employeeId).get();
if (found.size !== 1) throw new Error(`${found.size} faculty records have Employee ID ${employeeId}`);
const faculty = found.docs[0].data();
if (!faculty.userUid || !faculty.legalName) throw new Error("The faculty record has no login or no name");

for (const id of ids) {
  const ref = college.collection("publications").doc(id);
  const result = await db.runTransaction(async (tx) => {
    const pub = (await tx.get(ref)).data();
    if (!pub?.details?.authors) return "not found, or has no author list - skipped";
    const hits = pub.details.authors.filter((a) => !a.isInternal && nameKey(a.name) === nameKey(faculty.legalName));
    if (hits.length !== 1) return `${hits.length} External authors named ${faculty.legalName} - skipped`;
    const authors = pub.details.authors.map((a) => {
      if (a !== hits[0]) return a;
      const { affiliationCountry, ...rest } = a;
      void affiliationCountry;
      return {
        ...rest, isInternal: true, authorType: "FACULTY", facultyId: employeeId, name: faculty.legalName,
        affiliationCollegeId: collegeId, affiliationCollegeName: collegeName,
      };
    });
    const internal = authors.filter((a) => a.isInternal).length;
    if (apply) {
      tx.update(ref, {
        "details.authors": authors,
        "details.internalAuthorsCount": internal,
        "details.externalAuthorsCount": authors.length - internal,
        internalAuthorUids: FieldValue.arrayUnion(faculty.userUid),
        coAuthors: authors.map((a) => a.name).filter(Boolean).join(", "),
        updatedAt: new Date(),
      });
    }
    return `${apply ? "linked" : "would link"} "${hits[0].name}" (${pub.status ?? "APPROVED"}, owner ${pub.ownerName}) - ${pub.title}`;
  });
  console.log(`${id}: ${result}`);
}
if (!apply) console.log("Dry run - nothing was written. Add --apply to write.");
