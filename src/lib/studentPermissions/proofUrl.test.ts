import { describe, expect, it } from "vitest";
import { isOwnProofUrl, proofObjectOf } from "./rules";

const url = (object: string, bucket = "bkt", token = "") => `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(object)}?alt=media${token ? `&token=${token}` : ""}`;
const own = (uid = "u1", college = "c1") => `student-permission-proofs/${college}/${uid}/a.pdf`;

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
