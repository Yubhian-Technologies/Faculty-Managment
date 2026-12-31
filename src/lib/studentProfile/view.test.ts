import { describe, expect, it } from "vitest";
import { viewAccessOf } from "./view";

describe("on-screen student profile access", () => {
  it("College Office sees documents but not counselling", () => {
    expect(viewAccessOf("OFFICE", ["COLLEGE_OFFICE"])).toEqual({ counselling: false, documents: true });
  });
  it("Principal and College Admin see both", () => {
    expect(viewAccessOf("LEADERSHIP", ["PRINCIPAL"])).toEqual({ counselling: true, documents: true });
    expect(viewAccessOf("LEADERSHIP", ["COLLEGE_OFFICE", "COLLEGE_ADMIN"])).toEqual({ counselling: true, documents: true });
  });
  it("HOD and counsellor see counselling, not documents", () => {
    expect(viewAccessOf("HOD", ["HOD"])).toEqual({ counselling: true, documents: false });
    expect(viewAccessOf("MENTOR", ["PANEL_MEMBER"])).toEqual({ counselling: true, documents: false });
  });
});
