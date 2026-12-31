import { describe, expect, it } from "vitest";
import { initializeApp, getApps } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { DocumentChangedError, updateIfUnchanged } from "./updateIfUnchanged";

describe.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)("updateIfUnchanged on a real Firestore", () => {
  it("writes once from a version, and refuses the second writer of that version", async () => {
    if (!getApps().length) initializeApp({ projectId: "demo-ys" });
    const ref = getFirestore().collection("updateIfUnchanged").doc(`t${Date.now()}`);
    await ref.set({ status: "PENDING" });
    const read = await ref.get();
    await updateIfUnchanged(ref, read, { status: "APPROVED" });
    await expect(updateIfUnchanged(ref, read, { status: "CANCELLED" })).rejects.toThrow(DocumentChangedError);
    expect((await ref.get()).data()).toEqual({ status: "APPROVED" });
  });
});
