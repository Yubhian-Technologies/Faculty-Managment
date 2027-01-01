import { describe, expect, it } from "vitest";
import type { Firestore } from "firebase-admin/firestore";
import {
  afterLater, iosBrowserOf, isCheckInRole, isSetupRole, setupAlertsText, setupSteps, shouldShowSetup, SETUP_SNOOZE_MS, type DeviceFacts,
} from "@/lib/push/setup";
import { pushGroupOf, pushGroupsFor } from "@/lib/push/groups";
import { summarizeAdoption } from "@/lib/push/adoption";
import { pushDevicesApi } from "@/lib/push/devices";
import type { PushDevicesDoc } from "@/lib/push/send";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

const base: DeviceFacts = { platform: "android", standalone: false, added: false, canPrompt: false, iosBrowser: "safari", push: "off" };
const steps = (f: Partial<DeviceFacts>) => setupSteps({ ...base, ...f });

describe("device setup steps", () => {
  it("Android: one-tap Add when the browser offers it, else the menu steps; notifications one tap", () => {
    expect(steps({ canPrompt: true })).toMatchObject({ install: "prompt", push: "ready", complete: false });
    expect(steps({})).toMatchObject({ install: "manual" });
    expect(steps({ standalone: true, push: "on" })).toMatchObject({ install: "done", push: "done", complete: true });
    // Added in this browser before (shared storage with the app) counts as done.
    expect(steps({ added: true, push: "on" }).complete).toBe(true);
  });

  it("iPhone: Safari shows the Share steps, other browsers send them to Safari; notifications only in the app", () => {
    expect(steps({ platform: "ios", push: "needs-install" })).toMatchObject({ install: "ios-steps", push: "after-install", complete: false });
    expect(steps({ platform: "ios", iosBrowser: "other", push: "needs-install" })).toMatchObject({ install: "open-safari" });
    // Inside the Home Screen app: step 1 done, step 2 one tap.
    expect(steps({ platform: "ios", standalone: true, push: "off" })).toMatchObject({ install: "done", push: "ready", complete: false });
    expect(steps({ platform: "ios", standalone: true, push: "on" }).complete).toBe(true);
  });

  it("computer: installing is optional, so notifications on = set up", () => {
    expect(steps({ platform: "desktop", canPrompt: true, push: "on" })).toMatchObject({ install: "prompt", installOptional: true, complete: true });
    expect(steps({ platform: "desktop", push: "off" }).complete).toBe(false);
  });

  it("blocked notifications keep the card (to show how to allow); impossible ones do not", () => {
    expect(steps({ standalone: true, push: "denied" })).toMatchObject({ push: "blocked", complete: false });
    expect(steps({ standalone: true, push: "unsupported" })).toMatchObject({ push: "unavailable", complete: true });
    expect(steps({ standalone: true, push: "not-configured" }).complete).toBe(true);
  });

  it("location: only for logins that check in; allowed / blocked / asked, and it keeps the card open until allowed", () => {
    const ready = { standalone: true, push: "on" as const, needsLocation: true };
    expect(steps({ standalone: true, push: "on" })).toMatchObject({ location: "skip", complete: true });
    expect(steps({ ...ready, location: "prompt" })).toMatchObject({ location: "ready", complete: false });
    expect(steps({ ...ready, location: "denied" })).toMatchObject({ location: "blocked", complete: false });
    expect(steps({ ...ready, location: "granted" })).toMatchObject({ location: "done", complete: true });
    // A browser with no location at all does not hold the card open.
    expect(steps({ ...ready, location: "unsupported" })).toMatchObject({ location: "unavailable", complete: true });
    expect(steps({ platform: "ios", standalone: true, push: "on", needsLocation: true, location: "denied" }).location).toBe("blocked");
    expect(isCheckInRole("PANEL_MEMBER")).toBe(true);
    expect(isCheckInRole("HOD")).toBe(true);
    expect(isCheckInRole("COLLEGE_STAFF")).toBe(true);
    expect(isCheckInRole("EXAM_CELL")).toBe(true);
    expect(isCheckInRole("STUDENT")).toBe(false);
    expect(isCheckInRole("CLASS_LEADER")).toBe(false);
    expect(isCheckInRole("ADMINISTRATION")).toBe(false);
    expect(isCheckInRole(undefined)).toBe(false);
  });

  it("shows by itself until set up: Later = 3 days, never by itself after 3 Laters", () => {
    const open = steps({});
    const now = 1_000_000_000_000;
    expect(shouldShowSetup(open, {}, now)).toBe(true);
    let m = afterLater({}, now);
    expect(shouldShowSetup(open, m, now + SETUP_SNOOZE_MS - 1)).toBe(false);
    expect(shouldShowSetup(open, m, now + SETUP_SNOOZE_MS)).toBe(true);
    m = afterLater(afterLater(m, now), now);
    expect(m.laters).toBe(3);
    expect(shouldShowSetup(open, m, now + 10 * SETUP_SNOOZE_MS)).toBe(false);
    expect(shouldShowSetup(steps({ standalone: true, push: "on" }), {}, now)).toBe(false);
  });

  it("every login but a class leader's; students get their own wording and alert groups; Safari told apart", () => {
    expect(isSetupRole("PANEL_MEMBER")).toBe(true);
    expect(isSetupRole("STUDENT")).toBe(true);
    expect(setupAlertsText("STUDENT")).toBe("class change, exam fee, permission, gate pass and other alerts");
    expect(setupAlertsText("HOD")).toBe("leave, permission, substitute and class alerts");
    expect(pushGroupsFor("STUDENT")).toEqual(["CLASSES", "MY_REQUESTS", "REMINDERS", "OTHER"]);
    expect(pushGroupsFor("PANEL_MEMBER")).toHaveLength(5);
    // Every alert a student gets falls in one of their switches.
    for (const t of ["EXAM_FEE_NOTIFICATION", "STUDENT_PERMISSION_APPROVED", "STUDENT_PERMISSION_RETURNED", "STUDENT_PERMISSION_PROOF_DUE", "GATE_PASS_APPROVED", "CELL_REGISTRATION_OPEN", "PAYMENT_RECEIVED", "STUDENT_CLASS_CHANGE", "STUDENT_CLASS_CHANGE_CANCELLED"]) {
      expect(pushGroupsFor("STUDENT")).toContain(pushGroupOf(t));
    }
    const safari = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1";
    expect(iosBrowserOf(safari)).toBe("safari");
    expect(iosBrowserOf(safari.replace("Version/17.2", "CriOS/120.0"))).toBe("other");
    expect(iosBrowserOf("Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS]")).toBe("other");
  });
});

describe("Alerts On count", () => {
  it("counts logins with a device, the Home Screen app, and lists who has not set it up", () => {
    const dev = (app?: boolean) => ({ token: "t", platform: "android", ...(app ? { app } : {}), addedAt: "", lastSeenAt: "" });
    const devices = new Map<string, PushDevicesDoc | undefined>([
      ["u1", { uid: "u1", devices: { a: dev(true) } }],
      ["u2", { uid: "u2", devices: { b: dev() } }],
      ["u3", { uid: "u3", devices: {} }],
    ]);
    const s = summarizeAdoption([
      { facultyId: "f1", name: "Asha", department: "IT", uid: "u1" },
      { facultyId: "f2", name: "Bala", department: "IT", uid: "u2" },
      { facultyId: "f3", name: "Chitra", department: "CSE", uid: "u3" },
      { facultyId: "f4", name: "Dev", department: "IT", uid: "u4" },
      { facultyId: "f5", name: "Esha", department: "IT" },
    ], devices);
    expect(s).toMatchObject({ total: 4, on: 2, app: 1, noLogin: 1 });
    expect(s.notOn.map((p) => p.name)).toEqual(["Chitra", "Dev"]);
  });

  it("a device turned on in the Home Screen app stays counted as the app", async () => {
    const db = new FakeFirestore() as unknown as Firestore;
    const api = pushDevicesApi(db, () => new Date("2026-12-29T06:30:00Z"));
    const TOKEN = "token-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    await api.register("u1", TOKEN, "ios", true);
    expect((await api.read("u1")).devices[0].app).toBe(true);
    await api.register("u1", TOKEN, "ios", false);
    expect((await api.read("u1")).devices[0].app).toBe(true);
    await api.register("u2", "token-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "android");
    expect((await api.read("u2")).devices[0].app).toBe(false);
  });
});
