import { describe, expect, it } from "vitest";
import { makeCounter, readsOf, routeKeyOf, wrapCounted } from "./readCounter";

describe("read counter", () => {
  it("names a route without the ids in it", () => {
    expect(routeKeyOf("get", "/api/college/students/AbC123xyz456QwErTy78/lifecycle?x=1")).toBe("GET /api/college/students/:id/lifecycle");
    expect(routeKeyOf("POST", "/api/college/hod/dashboard")).toBe("POST /api/college/hod/dashboard");
    expect(routeKeyOf(null, null)).toBe("(not an API request)");
  });

  it("counts a snapshot, a query and a getAll list, at least one read each", () => {
    expect(readsOf({ exists: true })).toBe(1);
    expect(readsOf({ size: 0 })).toBe(1);
    expect(readsOf({ size: 70 })).toBe(70);
    expect(readsOf([1, 2, 3])).toBe(3);
  });

  it("logs the busiest routes first once the window has passed, then starts over", () => {
    let t = 0;
    const lines: string[] = [];
    const c = makeCounter((l) => lines.push(l), () => t);
    c.add("GET /a", 10);
    c.add("GET /b", 500);
    c.add("GET /a", 5);
    expect(lines).toHaveLength(0);
    t = 61_000;
    c.add("GET /c", 1);
    expect(lines).toHaveLength(1);
    const out = JSON.parse(lines[0].replace("[firestore-reads] ", ""));
    expect(out.total).toBe(516);
    expect(out.routes[0]).toEqual(["GET /b", { calls: 1, reads: 500 }]);
    expect(out.routes[1]).toEqual(["GET /a", { calls: 2, reads: 15 }]);
    c.flush();
    expect(lines).toHaveLength(1); // nothing new counted since
  });

  it("wraps a method once, still returns its result, and a failing read is left alone", async () => {
    class Q { async get() { return { size: 4 }; } async bad() { throw new Error("nope"); } }
    const seen: number[] = [];
    const proto = Q.prototype as unknown as Record<string, unknown>;
    wrapCounted(proto, "get", (n) => seen.push(n));
    wrapCounted(proto, "get", (n) => seen.push(n * 100)); // second install is ignored
    wrapCounted(proto, "bad", (n) => seen.push(n));
    expect(await new Q().get()).toEqual({ size: 4 });
    await expect(new Q().bad()).rejects.toThrow("nope");
    await Promise.resolve();
    expect(seen).toEqual([4]);
  });
});

describe("routeKeyOf keeps long route names", () => {
  it("only ids become :id", () => {
    expect(routeKeyOf("GET", "/api/college/student-attendance/today-periods")).toBe("GET /api/college/student-attendance/today-periods");
    expect(routeKeyOf("GET", "/api/leave/adjustment-requests")).toBe("GET /api/leave/adjustment-requests");
    expect(routeKeyOf("GET", "/api/college/students/AbC123xyz456QwErTy78/lifecycle")).toBe("GET /api/college/students/:id/lifecycle");
    expect(routeKeyOf("GET", "/api/college/students/12345")).toBe("GET /api/college/students/:id");
  });
});
