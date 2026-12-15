import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

const h = vi.hoisted(() => ({
  db: null as unknown,
  decoded: null as unknown,
  signedPayload: null as unknown,
  setCustomUserClaims: vi.fn(),
}));

vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: () => h.db,
  getAdminAuth: () => ({ setCustomUserClaims: h.setCustomUserClaims }),
}));
vi.mock("@/lib/auth/verifyFirebaseToken", () => ({
  verifyFirebaseToken: async () => h.decoded,
}));
vi.mock("@/lib/auth/sessionToken", () => ({
  signSession: async (payload: unknown) => {
    h.signedPayload = payload;
    return "signed-session";
  },
}));

import { POST } from "./route";

beforeEach(() => {
  h.db = new FakeFirestore({
    "systemUsers/admin-1": {
      uid: "admin-1",
      role: "ADMINISTRATION",
      locationId: "location-1",
      name: "Location Admin",
      email: "admin@example.com",
    },
    "locations/location-1/locationUsers/admin-1": {
      uid: "admin-1",
      role: "ADMINISTRATION",
      locationId: "location-1",
      name: "Location Admin",
      email: "admin@example.com",
      isActive: true,
    },
  });
  h.decoded = {
    uid: "admin-1",
    role: "ADMINISTRATION",
    email: "admin@example.com",
    exp: 2_000_000_000,
    iat: 1_900_000_000,
  };
  h.signedPayload = null;
  h.setCustomUserClaims.mockReset();
});

describe("POST /api/auth/session", () => {
  it("recovers a missing locationId from the system user record and repairs the claims", async () => {
    const response = await POST(
      new Request("https://example.test/api/auth/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "firebase-token" }),
      }),
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.locationId).toBe("location-1");
    expect(body.refreshToken).toBe(true);
    expect(h.setCustomUserClaims).toHaveBeenCalledWith("admin-1", {
      role: "ADMINISTRATION",
      locationId: "location-1",
    });
    expect(h.signedPayload).toMatchObject({
      role: "ADMINISTRATION",
      locationId: "location-1",
    });
  });
});
