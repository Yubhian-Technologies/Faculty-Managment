import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ request: null as unknown, denied: false }));
vi.mock("./queries", () => ({
  getRequest: async () => {
    if (h.denied) { const { ApprovalError } = await import("@/lib/approvals"); throw new ApprovalError("NOT_FOUND", "Request not found", 404); }
    return h.request;
  },
}));

import { ApprovalError } from "@/lib/approvals";
import { proofObjectForDraft, proofObjectForRequest } from "./proofAccess";
import { isOwnProofUrl, proofObjectOf } from "./rules";
import { draftProofLink, proofLink } from "./proofLink";
import type { ActingUser } from "./types";

const user: ActingUser = { uid: "u1", name: "Asha", collegeId: "c1", roles: ["STUDENT"] };
const url = (object: string, bucket = "bkt", token = "") => `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(object)}?alt=media${token ? `&token=${token}` : ""}`;
const own = (uid = "u1", college = "c1") => `student-permission-proofs/${college}/${uid}/a.pdf`;

const requestWith = (proof: string[], after: string[] = []) => ({
  id: "r1",
  payload: { proof: proof.map((u, i) => ({ url: u, name: `p${i}` })), afterProof: { status: "SUBMITTED", files: after.map((u, i) => ({ url: u, name: `a${i}` })) } },
});

beforeEach(() => { h.denied = false; h.request = requestWith([url(own())], [url(own("u1", "c1"), "bkt", "tok")]); });

describe("proofObjectOf / isOwnProofUrl", () => {
  it("reads the bucket and object from a link with or without a download token", () => {
    expect(proofObjectOf(url(own(), "bkt"))).toEqual({ bucket: "bkt", object: own() });
    expect(proofObjectOf(url(own(), "bkt", "t0k"))).toEqual({ bucket: "bkt", object: own() });
  });
  it("is null for anything that is not a Firebase Storage object link", () => {
    expect(proofObjectOf("https://evil.test/v0/b/bkt/o/x")).toBeNull();
    expect(proofObjectOf("http://firebasestorage.googleapis.com/v0/b/bkt/o/x")).toBeNull();
    expect(proofObjectOf("not a url")).toBeNull();
  });
  it("can be held to this project's own bucket: a same-named object in someone else's bucket is refused", () => {
    expect(isOwnProofUrl(url(own(), "bkt"), "c1", "u1", "bkt")).toBe(true);
    expect(isOwnProofUrl(url(own(), "attacker-bucket"), "c1", "u1", "bkt")).toBe(false);
    expect(isOwnProofUrl(url(own(), "attacker-bucket"), "c1", "u1")).toBe(true); // no bucket named: as before
  });
});

describe("a proof link inside a request (the viewer must be allowed to see the request)", () => {
  it("opens a document of the request", async () => {
    expect(await proofObjectForRequest({} as never, user, "r1", "proof", 0)).toEqual({ bucket: "bkt", object: own() });
    expect(await proofObjectForRequest({} as never, user, "r1", "after", 0)).toMatchObject({ object: own() });
  });
  it("answers 'not found' when the request cannot be viewed", async () => {
    h.denied = true;
    await expect(proofObjectForRequest({} as never, user, "r1", "proof", 0)).rejects.toMatchObject({ status: 404 });
  });
  it("answers 'not found' for a document that is not there", async () => {
    await expect(proofObjectForRequest({} as never, user, "r1", "proof", 3)).rejects.toBeInstanceOf(ApprovalError);
    await expect(proofObjectForRequest({} as never, user, "r1", "after", 5)).rejects.toMatchObject({ status: 404 });
  });
  it("never serves a file outside this college's proof folder, whatever the request says", async () => {
    h.request = requestWith([url("colleges/c1/payroll/secret.pdf"), url(own("u1", "c2"))]);
    await expect(proofObjectForRequest({} as never, user, "r1", "proof", 0)).rejects.toMatchObject({ status: 404 });
    await expect(proofObjectForRequest({} as never, user, "r1", "proof", 1)).rejects.toMatchObject({ status: 404 });
  });
});

describe("previewing a file you uploaded but have not submitted yet", () => {
  it("opens your own upload", () => {
    expect(proofObjectForDraft(user, url(own()))).toEqual({ bucket: "bkt", object: own() });
  });
  it("refuses another person's upload, another college's, and anything that is not a storage link", () => {
    expect(() => proofObjectForDraft(user, url(own("someone-else")))).toThrow(ApprovalError);
    expect(() => proofObjectForDraft(user, url(own("u1", "c2")))).toThrow(ApprovalError);
    expect(() => proofObjectForDraft(user, "https://evil.test/a.pdf")).toThrow(ApprovalError);
  });
});

describe("links the pages use", () => {
  it("a request's document", () => {
    expect(proofLink("r 1", "after", 2)).toBe("/api/college/student-permissions/proof?id=r%201&kind=after&i=2");
  });
  it("a draft upload", () => {
    expect(draftProofLink("https://x.test/a b")).toBe("/api/college/student-permissions/proof?file=https%3A%2F%2Fx.test%2Fa%20b");
  });
});
