import * as real from "./service";
import type { ActingUser } from "./service";

// A proof is always uploaded by the person who attaches it (the upload route saves it under their own uid), and the service
// checks that. The integration tests share one fixture link whatever user acts, so this service wrapper moves each proof link
// into the ACTING user's upload folder before the call - the same thing the upload route does for a real person.

type Proof = { url: string; name: string };
const intoFolderOf = (user: ActingUser, f: Proof): Proof => ({
  ...f,
  url: f.url.replace(/(student-permission-proofs%2F[^%]+%2F)[^%]+(%2F)/, `$1${encodeURIComponent(user.uid)}$2`),
});
const withUploader = <T>(user: ActingUser, input: T): T => {
  const proof = (input as { proof?: Proof[] } | null)?.proof;
  return Array.isArray(proof) ? ({ ...input, proof: proof.map((f) => intoFolderOf(user, f)) } as T) : input;
};

export const svcWithUploader = {
  ...real,
  createStudentRequest: (db: Parameters<typeof real.createStudentRequest>[0], user: ActingUser, raw: unknown) =>
    real.createStudentRequest(db, user, withUploader(user, raw)),
  createFacultyRequests: (db: Parameters<typeof real.createFacultyRequests>[0], user: ActingUser, raw: unknown) =>
    real.createFacultyRequests(db, user, withUploader(user, raw)),
  addDocuments: (db: Parameters<typeof real.addDocuments>[0], user: ActingUser, id: string, files: unknown) =>
    real.addDocuments(db, user, id, Array.isArray(files) ? files.map((f) => intoFolderOf(user, f as Proof)) : files),
};
