import { describe, expect, it } from "vitest";
import { lookAlikeRolls, rollFromFileName } from "./photoUpload";

describe("photo file names", () => {
  it("reads the Regd. No from the file name", () => {
    expect(rollFromFileName("26BV1A01001.jpg")).toBe("26BV1A01001");
    expect(rollFromFileName("26bv1a01001 (1).JPG")).toBe("26BV1A01001");
    expect(rollFromFileName(" 26BV1A 01001 .jpeg")).toBe("26BV1A01001");
  });
  it("offers look-alike spellings: a letter I / O typed for 1 / 0", () => {
    expect(lookAlikeRolls("26BVIA03006")).toContain("26BV1A03006");
    expect(lookAlikeRolls("26BV1A0O006")).toContain("26BV1A00006");
    expect(lookAlikeRolls("26BV1A03006")).toEqual([]);
  });
});
