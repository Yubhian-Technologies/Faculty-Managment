import { beforeEach, describe, expect, it, vi } from "vitest";

// Certificate Setup is edited by the Principal / VP AND the College Office; revoking an issued certificate stays with
// the Principal / VP. Each route's guard is captured (the guard then refuses, so nothing else runs).

const asked: string[][] = [];
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async (...roles: string[]) => { asked.push(roles); throw new Error("UNAUTHORIZED"); },
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => ({}) }));

const req = (method = "POST") => new Request("http://x/api", { method, body: method === "DELETE" ? undefined : "{}", headers: { "content-type": "application/json" } });
const params = { params: Promise.resolve({ id: "t1" }) };

beforeEach(() => { asked.length = 0; });

describe("certificate setup guards", () => {
  it("every setup write lets the College Office in", async () => {
    const routes = await Promise.all([
      import("./types/route").then((m) => m.POST(req())),
      import("./types/[id]/route").then((m) => m.PATCH(req("PATCH"), params)),
      import("./types/[id]/route").then((m) => m.DELETE(req("DELETE"), params)),
      import("./templates/route").then((m) => m.POST(req())),
      import("./templates/[id]/route").then((m) => m.PATCH(req("PATCH"), params)),
      import("./templates/[id]/route").then((m) => m.DELETE(req("DELETE"), params)),
      import("./settings/route").then((m) => m.PUT(req("PUT"))),
      import("./install/route").then((m) => m.POST(req())),
      import("../../upload/certificate-signature/route").then((m) => m.POST(req())),
    ]);
    expect(routes.every((r) => r.status === 401)).toBe(true);
    expect(asked).toHaveLength(9);
    for (const roles of asked) expect(roles).toEqual(["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE"]);
  });

  it("revoking stays with the Principal / VP", async () => {
    const { POST } = await import("../certificates/[id]/revoke/route");
    await POST(req(), params);
    expect(asked).toEqual([["PRINCIPAL", "VICE_PRINCIPAL"]]);
  });
});
