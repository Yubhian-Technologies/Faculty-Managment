import { beforeEach, describe, expect, it, vi } from "vitest";

// The public QR check (GET /api/public/certificate-verify/[code]): what a scanner sees for a genuine, a revoked
// and an unknown certificate, what it must never reveal, and the per-address limit.

const records = new Map<string, Record<string, unknown>>();
let failRead = false;
vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: () => ({
    collection: (name: string) => ({
      doc: (code: string) => ({
        get: async () => {
          if (failRead) throw new Error("boom");
          const data = name === "certificateVerifications" ? records.get(code) : undefined;
          return { exists: data !== undefined, data: () => data };
        },
      }),
    }),
  }),
}));

const { GET } = await import("./[code]/route");
const { resetRateLimits } = await import("@/lib/security/rateLimit");

let ip = 0;
const call = (code: string, address = `10.0.0.${++ip}`) =>
  GET(new Request(`https://app.test/api/public/certificate-verify/${code}`, { headers: { "x-forwarded-for": address } }), { params: Promise.resolve({ code }) });

const GENUINE = {
  collegeId: "c1", issuedId: "req-1", certificateNumber: "BON/2026/0001", typeName: "Bonafide Certificate", studentName: "Ravi Kumar",
  studentRollNumber: "22A31A0501", collegeName: "Test College", issuedAt: "2026-12-22T10:00:00.000Z", revoked: null,
};

beforeEach(() => {
  records.clear(); failRead = false; resetRateLimits();
  records.set("ABCDEF1234", { ...GENUINE });
  records.set("REVOKED001", { ...GENUINE, revoked: { at: "2026-12-23T09:00:00.000Z", reason: "Private reason" } });
});

describe("public certificate check", () => {
  it("confirms a genuine certificate with only the printed details", async () => {
    const res = await call("ABCDEF1234");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.valid).toBe(true);
    expect(body.certificate).toEqual({
      certificateNumber: "BON/2026/0001", typeName: "Bonafide Certificate", studentName: "Ravi Kumar", studentRollNumber: "22A31A0501",
      collegeName: "Test College", issuedAt: "2026-12-22T10:00:00.000Z", revokedAt: null,
    });
  });

  it("never returns the college id, the request id or any other stored field", async () => {
    const text = JSON.stringify(await (await call("ABCDEF1234")).json());
    expect(text).not.toContain("c1");
    expect(text).not.toContain("req-1");
    expect(text).not.toContain("collegeId");
    expect(text).not.toContain("issuedId");
  });

  it("says a revoked certificate is not valid, with the date but not the reason", async () => {
    const body = await (await call("REVOKED001")).json();
    expect(body.valid).toBe(false);
    expect(body.certificate.revokedAt).toBe("2026-12-23T09:00:00.000Z");
    expect(JSON.stringify(body)).not.toContain("Private reason");
  });

  it("answers an unknown code with 404 and nothing else", async () => {
    const res = await call("ZZZZZZ9999");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ valid: false });
  });

  it("refuses a malformed code without looking it up", async () => {
    for (const code of ["abc", "lower12345", "AB CD EF", "A".repeat(40), "..%2F..%2Fx"]) {
      const res = await call(code);
      expect(res.status).toBe(404);
    }
  });

  it("limits one address to 30 checks a minute and then answers 429", async () => {
    const address = "203.0.113.9";
    for (let i = 0; i < 30; i++) expect((await call("ABCDEF1234", address)).status).toBe(200);
    expect((await call("ABCDEF1234", address)).status).toBe(429);
    // Another address is not affected.
    expect((await call("ABCDEF1234", "203.0.113.10")).status).toBe(200);
  });

  it("answers a database failure with the fixed 500 message and no internals", async () => {
    failRead = true;
    const res = await call("ABCDEF1234");
    expect(res.status).toBe(500);
    const text = JSON.stringify(await res.json());
    expect(text).toContain("Unable to complete the request");
    expect(text).not.toContain("boom");
  });
});
