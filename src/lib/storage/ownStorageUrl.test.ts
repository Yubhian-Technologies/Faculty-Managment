import { afterEach, describe, expect, it, vi } from "vitest";
import { ownStorageObjectPath } from "./ownStorageUrl";

const url = (bucket: string, path: string) =>
  `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(path)}?alt=media&token=t`;

afterEach(() => vi.unstubAllEnvs());

describe("ownStorageObjectPath", () => {
  it("returns the object path for this project's bucket, under either of its names", () => {
    vi.stubEnv("NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET", "demo.firebasestorage.app");
    expect(ownStorageObjectPath(url("demo.firebasestorage.app", "colleges/c1/resumes/a b.pdf"))).toBe("colleges/c1/resumes/a b.pdf");
    expect(ownStorageObjectPath(url("demo.appspot.com", "profile-photos/x.jpg"))).toBe("profile-photos/x.jpg");
  });
  it("refuses other buckets, hosts, protocols and shapes", () => {
    vi.stubEnv("NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET", "demo.firebasestorage.app");
    for (const bad of [
      url("attacker.appspot.com", "colleges/c1/resumes/x.html"),
      url("demo.firebasestorage.app", "x").replace("https:", "http:"),
      "https://vishnupeople.in/api/pdf/image-proxy?url=colleges/c1/resumes/",
      "https://firebasestorage.googleapis.com/v0/b/demo.firebasestorage.app/o/..%2F..%2F..%2Fb%2Fattacker%2Fo%2Fx/../../../attacker/o/x",
      "https://firebasestorage.googleapis.com/v0/b/demo.firebasestorage.app",
      "https://firebasestorage.googleapis.com/v0/b/demo.firebasestorage.app/o/%E0%A4%A",
      "not a url",
    ]) {
      expect(ownStorageObjectPath(bad), bad).toBeNull();
    }
  });
  it("refuses everything when no bucket is configured", () => {
    vi.stubEnv("NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET", "");
    expect(ownStorageObjectPath(url("demo.firebasestorage.app", "a.png"))).toBeNull();
  });
});
