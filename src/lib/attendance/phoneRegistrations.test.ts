import { beforeEach, describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import {
  LIST_WHOLE_COLLEGE_AT, clearPhoneRegistrationCache, phoneRegistrationOf, phoneRegistrations, phoneRegistrationsFor,
} from "./phoneRegistrations";
import { resolveFaceRegisteredAt } from "./registration";

// One person's month view used to read EVERY passkey of the college (712k reads on 23/12/2026); now it reads only that
// person's. The answers stay the same as the whole-college map's.

const C = "colleges/c1";
const d = (s: string) => new Date(`${s}T04:00:00Z`);
let db: FakeFirestore;

function seed(method: string, count = 300) {
  const docs: Record<string, Record<string, unknown>> = { [`${C}/settings/selfCheckIn`]: { method } };
  for (let i = 0; i < count; i++) docs[`${C}/passkeys/k${i}`] = { uid: `u${i}`, createdAt: d("2026-11-01") };
  docs[`${C}/passkeys/a1`] = { uid: "amy", createdAt: d("2026-12-10") };
  docs[`${C}/passkeys/a2`] = { uid: "amy", createdAt: d("2026-12-02") };
  docs[`${C}/passkeys/nodate`] = { uid: "ned" };
  docs[`${C}/users/amy`] = { role: "HOD", faceRegisteredAt: { toDate: () => d("2026-12-05") } };
  db = new FakeFirestore(docs);
}

beforeEach(() => { clearPhoneRegistrationCache(); seed("PASSKEY"); });

describe("phoneRegistrationOf", () => {
  it("reads only that person's passkeys and gives the earliest date", async () => {
    expect(await phoneRegistrationOf(db as never, "c1", "amy")).toEqual(d("2026-12-02"));
    expect(db.reads).toBe(2); // amy's two passkeys - not the college's 303
  });

  it("matches the whole-college map for every case: none, no date, a date", async () => {
    const whole = await phoneRegistrations(db as never, "c1");
    clearPhoneRegistrationCache();
    for (const uid of ["amy", "ned", "u7", "nobody"]) {
      clearPhoneRegistrationCache();
      expect(await phoneRegistrationOf(db as never, "c1", uid)).toEqual(whole.get(uid));
    }
    expect(await phoneRegistrationOf(db as never, "c1", "nobody")).toBeUndefined();
    expect(await phoneRegistrationOf(db as never, "c1", "ned")).toBeNull(); // a phone, no date: still registered
  });

  it("is kept 60 s, and uses the whole-college map when this server already holds it", async () => {
    await phoneRegistrationOf(db as never, "c1", "amy");
    const before = db.reads;
    await phoneRegistrationOf(db as never, "c1", "amy");
    expect(db.reads).toBe(before);
    clearPhoneRegistrationCache();
    await phoneRegistrations(db as never, "c1");
    const after = db.reads;
    expect(await phoneRegistrationOf(db as never, "c1", "u5")).toEqual(d("2026-11-01"));
    expect(db.reads).toBe(after);
  });

  it("a FACE-only college ignores phones and reads none", async () => {
    seed("FACE");
    expect(await phoneRegistrationOf(db as never, "c1", "amy")).toBeUndefined();
    expect(db.reads).toBe(0);
  });
});

describe("phoneRegistrationsFor", () => {
  it("a small list reads per person; the result keeps only people with a phone", async () => {
    const m = await phoneRegistrationsFor(db as never, "c1", ["amy", "ned", "nobody", "amy"]);
    expect(db.reads).toBe(3);
    expect([...m.keys()].sort()).toEqual(["amy", "ned"]);
    expect(m.get("ned")).toBeNull();
  });

  it(`from ${LIST_WHOLE_COLLEGE_AT} people reads the whole college once`, async () => {
    const uids = Array.from({ length: LIST_WHOLE_COLLEGE_AT }, (_, i) => `u${i}`);
    const m = await phoneRegistrationsFor(db as never, "c1", uids);
    expect(db.reads).toBe(303);
    expect(m.get("u149")).toEqual(d("2026-11-01"));
  });
});

describe("resolveFaceRegisteredAt (the month view)", () => {
  it("the earlier of face and phone, reading only this person's passkeys", async () => {
    expect(await resolveFaceRegisteredAt(db as never, "c1", "amy", "HOD")).toEqual(d("2026-12-02"));
    expect(db.reads).toBe(2);
  });
  it("uses a list's map when given one (no reads of its own)", async () => {
    const phones = new Map([["amy", d("2026-11-20")]]);
    expect(await resolveFaceRegisteredAt(db as never, "c1", "amy", "HOD", phones)).toEqual(d("2026-11-20"));
    expect(db.reads).toBe(0);
  });
});
