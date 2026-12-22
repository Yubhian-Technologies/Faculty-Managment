// The only links a page uses to open a proof document. Uploaded proofs are private: a document opens through the
// proof route, which checks the viewer may see the request (or that the file is the viewer's own draft upload) and then
// sends them to a short-lived link. Safe to import from a page.

export type ProofKind = "proof" | "after";

const ROUTE = "/api/college/student-permissions/proof";

/** A document of a request: `proof` = attached when raised or added later, `after` = proof uploaded after the event. */
export const proofLink = (requestId: string, kind: ProofKind, index: number): string =>
  `${ROUTE}?id=${encodeURIComponent(requestId)}&kind=${kind}&i=${index}`;

/** A file the viewer has just uploaded and not yet submitted (it belongs to no request yet). */
export const draftProofLink = (url: string): string => `${ROUTE}?file=${encodeURIComponent(url)}`;
