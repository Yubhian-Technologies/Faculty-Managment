import { describe, expect, it } from "vitest";
import { isTransientFailure, readJsonOrNull, unexpectedResponseMessage } from "./apiResponse";

describe("readJsonOrNull", () => {
  it("returns the JSON body", async () => {
    expect(await readJsonOrNull<{ error: string }>(new Response(JSON.stringify({ error: "x" }), { status: 400 }))).toEqual({ error: "x" });
  });
  it("returns null for an HTML error page instead of throwing", async () => {
    expect(await readJsonOrNull(new Response("<!DOCTYPE html><html></html>", { status: 502 }))).toBeNull();
  });
  it("returns null for an empty body", async () => {
    expect(await readJsonOrNull(new Response("", { status: 504 }))).toBeNull();
  });
});

describe("isTransientFailure", () => {
  it("is a server failure with no JSON body", () => {
    expect(isTransientFailure(502, null)).toBe(true);
    expect(isTransientFailure(500, null)).toBe(true);
  });
  it("is not a JSON answer (the route spoke) or a client error", () => {
    expect(isTransientFailure(500, { error: "Unable to complete the request." })).toBe(false);
    expect(isTransientFailure(404, null)).toBe(false);
    expect(isTransientFailure(403, null)).toBe(false);
  });
});

describe("unexpectedResponseMessage", () => {
  it("follows the wording rules", () => {
    expect(unexpectedResponseMessage("save the timings", 502)).toBe("Unable to save the timings. The server returned an unexpected response (502). Try again; if it continues, contact the administrator.");
  });
});
