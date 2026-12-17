import { describe, expect, it } from "vitest";
import { Firestore } from "firebase-admin/firestore";
import { collectionLabelOf, collectionPartsOf, makeCounter, readsOf, routeKeyOf, wrapCounted } from "./readCounter";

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

// The reads are also split by COLLECTION (id only) so a route's cost per collection is measured, not guessed.
describe("read counter: collections", () => {
  // A real Firestore object (no network is touched by building a query), so the internals the counter reads are the installed SDK's own.
  const db = new Firestore({ projectId: "demo-read-counter" });
  const slots = db.collection("colleges").doc("c1").collection("timetableSlots");

  it("names the collection of a query, a collection, a document and a collection-group query - the id only", () => {
    expect(collectionLabelOf(slots)).toBe("timetableSlots");
    expect(collectionLabelOf(slots.where("day", "==", "MON").where("facultyId", "==", "f1"))).toBe("timetableSlots");
    expect(collectionLabelOf(slots.doc("s1"))).toBe("timetableSlots");
    expect(collectionLabelOf(db.collectionGroup("timetableSlots").where("x", "==", 1))).toBe("group:timetableSlots");
    expect(collectionLabelOf(db.collection("colleges"))).toBe("colleges");
    expect(collectionLabelOf(undefined)).toBe("?");
    expect(collectionLabelOf({})).toBe("?");
  });

  it("splits one read: get on the query or document itself, get with the thing as an argument (a transaction), getAll per reference", () => {
    expect(collectionPartsOf("get", slots.where("day", "==", "MON"), [], 731)).toEqual([["timetableSlots", 731]]);
    expect(collectionPartsOf("get", slots.doc("s1"), [], 1)).toEqual([["timetableSlots", 1]]);
    const tx = { notAReadable: true }; // a Transaction: the read target is its first argument
    expect(collectionPartsOf("get", tx, [slots.where("day", "==", "MON")], 40)).toEqual([["timetableSlots", 40]]);
    expect(collectionPartsOf("get", tx, [slots.doc("s1")], 1)).toEqual([["timetableSlots", 1]]);
    const subjects = db.collection("colleges").doc("c1").collection("subjects");
    const parts = collectionPartsOf("getAll", db, [slots.doc("a"), slots.doc("b"), subjects.doc("x"), { fieldMask: ["name"] }], 3);
    expect(Object.fromEntries(parts)).toEqual({ timetableSlots: 2, subjects: 1 }); // a trailing read-options object is not a reference
    expect(collectionPartsOf("getAll", db, [], 5)).toEqual([["?", 5]]);
  });

  it("logs byCollection and routeCollections next to the unchanged routes list", () => {
    let t = 0; const lines: string[] = [];
    const c = makeCounter((l) => lines.push(l), () => t);
    c.add("GET /late", 24, [["timetableSlots", 18], ["studentAttendance", 6]]);
    c.add("GET /late", 24, [["timetableSlots", 20], ["studentAttendance", 4]]);
    c.add("GET /dash", 100, [["timetableSlots", 70], ["students", 30]]);
    c.add("GET /plain", 5); // an old-style call without a split still counts
    t = 61_000; c.add("GET /x", 1);
    const out = JSON.parse(lines[0].replace("[firestore-reads] ", ""));
    expect(out.routes[0]).toEqual(["GET /dash", { calls: 1, reads: 100 }]); // unchanged shape
    expect(out.routes[1]).toEqual(["GET /late", { calls: 2, reads: 48 }]);
    expect(Object.fromEntries(out.byCollection)).toEqual({ timetableSlots: 108, students: 30, studentAttendance: 10 });
    expect(out.byCollection[0]).toEqual(["timetableSlots", 108]); // largest first
    const rc = Object.fromEntries(out.routeCollections);
    expect(rc["GET /late"]).toEqual({ timetableSlots: 38, studentAttendance: 10 });
    expect(rc["GET /dash"]).toEqual({ timetableSlots: 70, students: 30 });
    expect(rc["GET /plain"]).toEqual({}); // no split given: no collections claimed
  });

  it("keeps the log line small: 40 collections in total, 30 routes, 8 collections each", () => {
    let t = 0; const lines: string[] = [];
    const c = makeCounter((l) => lines.push(l), () => t);
    for (let r = 0; r < 45; r++) c.add(`GET /r${r}`, 100 + r, Array.from({ length: 12 }, (_, k) => [`col${r}_${k}`, 10 + k] as [string, number]));
    t = 61_000; c.add("GET /x", 1);
    const out = JSON.parse(lines[0].replace("[firestore-reads] ", ""));
    expect(out.byCollection.length).toBe(40);
    expect(out.routeCollections.length).toBe(30);
    expect(Object.keys(out.routeCollections[0][1]).length).toBe(8);
    expect(out.routes.length).toBe(46); // the routes list itself is as before (under its own 60 cap)
    expect(lines[0].length).toBeLessThan(20_000);
  });

  it("a window starts over after each line: nothing of the last window's collections is carried", () => {
    let t = 0; const lines: string[] = [];
    const c = makeCounter((l) => lines.push(l), () => t);
    c.add("GET /a", 10, [["students", 10]]);
    t = 61_000; c.add("GET /b", 1, [["subjects", 1]]); // flushes the first window (which now holds /a and /b)
    t = 130_000; c.add("GET /c", 2, [["courses", 2]]);
    c.flush();
    const second = JSON.parse(lines[1].replace("[firestore-reads] ", ""));
    expect(Object.fromEntries(second.byCollection)).toEqual({ courses: 2 });
  });

  it("wrapCounted passes the split on, and a failing splitter never affects the read or the count", async () => {
    class Q { async get() { return { size: 3 }; } }
    const seen: [number, unknown][] = [];
    const proto = Q.prototype as unknown as Record<string, unknown>;
    wrapCounted(proto, "get", (n, parts) => seen.push([n, parts]), () => [["timetableSlots", 3]]);
    expect(await new Q().get()).toEqual({ size: 3 });
    await Promise.resolve();
    expect(seen).toEqual([[3, [["timetableSlots", 3]]]]);

    class Q2 { async get() { return { size: 2 }; } }
    const seen2: [number, unknown][] = [];
    wrapCounted(Q2.prototype as unknown as Record<string, unknown>, "get", (n, parts) => seen2.push([n, parts]), () => { throw new Error("splitter bug"); });
    expect(await new Q2().get()).toEqual({ size: 2 });
    await Promise.resolve();
    expect(seen2).toEqual([[2, undefined]]); // still counted, just without a split
  });
});
