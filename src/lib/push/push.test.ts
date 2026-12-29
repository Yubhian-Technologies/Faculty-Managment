import { describe, expect, it } from "vitest";
import { cleanPrefs, inQuietHours, pushGroupOf, shouldPush } from "@/lib/push/groups";
import { buildMessages, sendPush, PUSH_DEVICES, type Messenger, type WebPushMessage } from "@/lib/push/send";
import { pushDevicesApi } from "@/lib/push/devices";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import type { Firestore } from "firebase-admin/firestore";

// 12:00 IST = 06:30 UTC; 22:00 IST = 16:30 UTC.
const noonIst = new Date("2026-12-29T06:30:00Z");
const nightIst = new Date("2026-12-29T16:30:00Z");
const TOKEN_A = "token-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const TOKEN_B = "token-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

describe("alert groups", () => {
  it.each([
    ["LEAVE_PENDING_APPROVAL", "APPROVALS"],
    ["PERMISSION_REQUESTED", "APPROVALS"],
    ["ATTENDANCE_REGULARIZATION_SENT", "APPROVALS"],
    ["LEAVE_APPROVED", "MY_REQUESTS"],
    ["BUDGET_REQUEST_APPROVED", "MY_REQUESTS"],
    ["ATTENDANCE_REGULARIZATION_RETURNED", "MY_REQUESTS"],
    ["SUBSTITUTE_ASSIGNED", "CLASSES"],
    ["CLASS_ADJUSTMENT_REQUEST", "CLASSES"],
    ["CLASS_ADJUSTMENT_ACCEPTED", "CLASSES"],
    ["ATTENDANCE_NOT_POSTED", "CLASSES"],
    ["CLASS_STARTING_SOON", "CLASSES"],
    ["LEAVE_OD_PROOF_UPLOAD_REMINDER", "REMINDERS"],
    ["GENERAL", "OTHER"],
  ])("%s -> %s", (type, group) => expect(pushGroupOf(type)).toBe(group));
});

describe("quiet hours and settings", () => {
  it("default quiet hours are 21:00 - 07:00 IST, across midnight", () => {
    expect(inQuietHours(undefined, nightIst)).toBe(true);
    expect(inQuietHours(undefined, noonIst)).toBe(false);
    expect(inQuietHours(null, nightIst)).toBe(false);
    expect(inQuietHours({ from: "12:00", to: "13:00" }, noonIst)).toBe(true);
    expect(inQuietHours({ from: "09:00", to: "09:00" }, noonIst)).toBe(false);
  });

  it("an urgent class alert comes even in quiet hours; a group switched off never comes", () => {
    expect(shouldPush({}, "LEAVE_APPROVED", nightIst)).toBe(false);
    expect(shouldPush({}, "CLASS_STARTING_SOON", nightIst)).toBe(true);
    expect(shouldPush({ groups: { CLASSES: false } }, "CLASS_STARTING_SOON", nightIst)).toBe(false);
    expect(shouldPush({ enabled: false }, "LEAVE_APPROVED", noonIst)).toBe(false);
    expect(shouldPush({ groups: { MY_REQUESTS: false } }, "LEAVE_APPROVED", noonIst)).toBe(false);
    expect(shouldPush({ groups: { MY_REQUESTS: false } }, "LEAVE_PENDING_APPROVAL", noonIst)).toBe(true);
  });

  it("settings from the browser are cleaned", () => {
    expect(cleanPrefs({ enabled: true, groups: { CLASSES: false, NOPE: true }, quiet: { from: "9:30", to: "06:00" } }))
      .toEqual({ enabled: true, groups: { CLASSES: false }, quiet: { from: "09:30", to: "06:00" } });
    expect(cleanPrefs({ quiet: null })).toEqual({ quiet: null });
    expect(cleanPrefs({ quiet: { from: "25:00", to: "06:00" } })).toBeNull();
    expect(cleanPrefs("x")).toBeNull();
  });
});

function fakeMessenger(fail: Record<string, string> = {}) {
  const sent: WebPushMessage[] = [];
  const messenger: Messenger = {
    async sendEach(messages) {
      sent.push(...messages);
      return { responses: messages.map((m) => (fail[m.token] ? { success: false, error: { code: fail[m.token] } } : { success: true })) };
    },
  };
  return { sent, messenger };
}

describe("devices and sending", () => {
  it("registers a device, sends to every device of the person, and drops a dead token", async () => {
    const db = new FakeFirestore() as unknown as Firestore;
    const api = pushDevicesApi(db, () => noonIst);
    await api.register("u1", TOKEN_A, "android");
    await api.register("u1", TOKEN_B, "desktop");
    expect((await api.read("u1")).devices.map((d) => d.platform).sort()).toEqual(["android", "desktop"]);

    const { sent, messenger } = fakeMessenger({ [TOKEN_B]: "messaging/registration-token-not-registered" });
    const n = await sendPush(db, [{ uid: "u1", collegeId: "c1", type: "LEAVE_PENDING_APPROVAL", title: "Leave Waiting", message: "Asha applied for CL.", link: "/hod/leave-approvals" }], { messenger, now: noonIst });
    expect(n).toBe(1);
    expect(sent.map((m) => m.token).sort()).toEqual([TOKEN_A, TOKEN_B]);
    expect(sent[0].data).toMatchObject({ title: "Leave Waiting", body: "Asha applied for CL.", link: "/hod/leave-approvals" });
    expect((await api.read("u1")).devices.map((d) => d.platform)).toEqual(["android"]);
  });

  it("nobody with no device, a switched-off person or quiet hours: nothing is sent", async () => {
    const db = new FakeFirestore() as unknown as Firestore;
    const api = pushDevicesApi(db, () => noonIst);
    await api.register("u2", TOKEN_A, "android");
    await api.savePrefs("u2", { enabled: false });
    const { sent, messenger } = fakeMessenger();
    await sendPush(db, [
      { uid: "nobody", collegeId: "c1", type: "LEAVE_APPROVED", title: "t", message: "m" },
      { uid: "u2", collegeId: "c1", type: "LEAVE_APPROVED", title: "t", message: "m" },
    ], { messenger, now: noonIst });
    expect(sent).toHaveLength(0);
    await api.savePrefs("u2", {});
    await sendPush(db, [{ uid: "u2", collegeId: "c1", type: "LEAVE_APPROVED", title: "t", message: "m" }], { messenger, now: nightIst });
    expect(sent).toHaveLength(0);
    await sendPush(db, [{ uid: "u2", collegeId: "c1", type: "CLASS_STARTING_SOON", title: "t", message: "m" }], { messenger, now: nightIst });
    expect(sent).toHaveLength(1);
    expect(sent[0].webpush.headers.Urgency).toBe("high");
  });

  it("a browser that another person turns on leaves the first person's list", async () => {
    const db = new FakeFirestore() as unknown as Firestore;
    const api = pushDevicesApi(db, () => noonIst);
    await api.register("u1", TOKEN_A, "desktop");
    await api.register("u2", TOKEN_A, "desktop");
    expect((await api.read("u1")).devices).toHaveLength(0);
    expect((await api.read("u2")).devices).toHaveLength(1);
    await api.remove("u2", { token: TOKEN_A });
    expect((await api.read("u2")).devices).toHaveLength(0);
  });

  it("a bad token is refused", async () => {
    const db = new FakeFirestore() as unknown as Firestore;
    await expect(pushDevicesApi(db).register("u1", "short", "android")).rejects.toThrow(/INVALID:/);
  });

  it("buildMessages keeps title / body short and marks urgent ones", () => {
    const docs = new Map([["u1", { uid: "u1", devices: { d1: { token: TOKEN_A, platform: "android", addedAt: "", lastSeenAt: "" } } }]]);
    const [m] = buildMessages([{ uid: "u1", collegeId: "c1", type: "CLASS_STARTING_SOON", title: "x".repeat(300), message: "y".repeat(900), tag: "n1" }], docs, nightIst);
    expect(m.data.title).toHaveLength(120);
    expect(m.data.body).toHaveLength(400);
    expect(m.data).toMatchObject({ urgent: "1", tag: "n1", link: "/" });
    expect(PUSH_DEVICES).toBe("pushDevices");
  });
});
