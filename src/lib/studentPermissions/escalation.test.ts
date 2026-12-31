import type { Firestore } from "firebase-admin/firestore";
import { describe, expect, it, vi } from "vitest";
import { runPermissionEscalation } from "./escalation";

vi.mock("./wiring", () => ({
  engine: () => ({ escalateOverdue: async () => ["a", "b"], retryFailedEffects: async () => 1 }),
}));
vi.mock("./proofReminders", () => ({ sendProofReminders: async () => 3 }));
vi.mock("./effectAlerts", () => ({ alertFailedEffects: async () => 1 }));

const dbWith = (ids: string[]) =>
  ({ collection: () => ({ select: () => ({ get: async () => ({ docs: ids.map((id) => ({ id })) }) }) }) }) as unknown as Firestore;

describe("runPermissionEscalation", () => {
  it("adds up every college's counts when colleges run side by side", async () => {
    const report = await runPermissionEscalation(dbWith(["c1", "c2", "c3", "c4", "c5", "c6"]));
    expect(report).toEqual({ colleges: 6, escalated: 12, effectsRetried: 6, effectAlerts: 6, remindersSent: 18, failedColleges: [] });
  });
});
