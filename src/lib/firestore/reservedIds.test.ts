import { describe, expect, it } from "vitest";
import { isReservedDocId, usableDocIds } from "./reservedIds";
import { CRT_SUBJECT_ID } from "@/lib/crt/server";

describe("reserved Firestore document ids", () => {
  it("recognises the ids Firestore refuses", () => {
    for (const id of ["__crt__", "__name__", "__x__", "__a__b__", ".", ".."]) expect(isReservedDocId(id), id).toBe(true);
  });
  it("accepts ordinary ids, including ones that merely contain or start with underscores", () => {
    for (const id of ["abc123", "crt-overlay", "_x_", "__x", "x__", "sec___crt__", "a__b"]) expect(isReservedDocId(id), id).toBe(false);
  });
  it("drops reserved, empty and missing ids and keeps the rest in order", () => {
    expect(usableDocIds(["a", "__crt__", "", undefined, null, "b", ".."])).toEqual(["a", "b"]);
    expect(usableDocIds(new Set(["x", "__y__"]))).toEqual(["x"]);
  });
  it("the virtual CRT subject id is a valid Firestore id (a lookup of it must not throw)", () => {
    expect(isReservedDocId(CRT_SUBJECT_ID)).toBe(false);
  });
});
