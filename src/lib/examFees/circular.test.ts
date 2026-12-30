import { describe, expect, it } from "vitest";
import { circularFileError, MAX_CIRCULAR_BYTES } from "./circular";

const bytes = (s: string) => new TextEncoder().encode(s);

describe("exam fee circular upload", () => {
  it("takes only a real PDF up to 10 MB", () => {
    expect(circularFileError(bytes("%PDF-1.7\n..."), "notice.pdf")).toBeNull();
    expect(circularFileError(bytes("PK\u0003\u0004"), "notice.pdf")).toMatch(/is not a PDF/);
    expect(circularFileError(new Uint8Array(0), "x.pdf")).toBe("Select a PDF file to upload.");
    const big = new Uint8Array(MAX_CIRCULAR_BYTES + 1);
    big.set(bytes("%PDF-"));
    expect(circularFileError(big, "big.pdf")).toMatch(/larger than 10 MB/);
  });
});
