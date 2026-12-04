import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getBatch, getMessage, sendBatch, sendTemplate, treeexFetch, TreeexError } from "./treeex";

// The Treeex client against a fake fetch: base URL + /v1 paths, the X-API-Key header, Idempotency-Key, 429 backoff,
// one retry of a 500 with the same key, no retry of other 4xx, and the response shapes read from the documented fields.

type Call = { url: string; init: RequestInit };
function fakeFetch(responses: { status: number; body: unknown }[]) {
  const calls: Call[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = responses[Math.min(calls.length - 1, responses.length - 1)];
    return new Response(JSON.stringify(r.body), { status: r.status });
  }) as unknown as typeof fetch;
  return { fn, calls };
}
const noSleep = async () => undefined;
const headersOf = (c: Call) => c.init.headers as Record<string, string>;

beforeEach(() => { process.env.TREEEX_API_KEY = "tx_sk_test"; });
afterEach(() => { delete process.env.TREEEX_API_KEY; });

describe("treeex client", () => {
  it("sends by template_id on a channel_id (the documented single-send fields), never the name as well", async () => {
    const f = fakeFetch([{ status: 202, body: { success: true, message_id: "m-9", status: "enqueued", idempotent_replay: true } }]);
    const r = await sendTemplate({ to: "+919876543210", templateId: "tpl-uuid", channelId: "ch-uuid", languageCode: "en", variables: ["1", "2"], idempotencyKey: "WAMR-c-s-0" }, { fetcher: f.fn, sleep: noSleep });
    const body = JSON.parse(String(f.calls[0].init.body));
    expect(body).toEqual({ to: "+919876543210", template_id: "tpl-uuid", channel_id: "ch-uuid", language_code: "en", variables: ["1", "2"] });
    expect(headersOf(f.calls[0])["Idempotency-Key"]).toBe("WAMR-c-s-0");
    expect(r.idempotentReplay).toBe(true);
  });

  it("sends a template to /v1/messages with the key and the idempotency key", async () => {
    const f = fakeFetch([{ status: 202, body: { success: true, message_id: "m-1", status: "enqueued", idempotent_replay: false } }]);
    const r = await sendTemplate({ to: "+919876543210", template: "student_absent", languageCode: "en", variables: ["A", "B"], idempotencyKey: "WA-1" }, { fetcher: f.fn, sleep: noSleep });
    expect(r).toEqual({ messageId: "m-1", status: "enqueued", idempotentReplay: false });
    expect(f.calls[0].url).toBe("https://api.treeex.in/v1/messages");
    expect(headersOf(f.calls[0])["X-API-Key"]).toBe("tx_sk_test");
    expect(headersOf(f.calls[0])["Idempotency-Key"]).toBe("WA-1");
    expect(JSON.parse(String(f.calls[0].init.body))).toEqual({ to: "+919876543210", template: "student_absent", language_code: "en", variables: ["A", "B"] });
  });

  it("refuses a path that isn't /v1 and a missing key", async () => {
    await expect(treeexFetch("GET", "/api/v1/messages/x")).rejects.toThrow(/\/v1\//);
    delete process.env.TREEEX_API_KEY;
    await expect(getMessage("x")).rejects.toMatchObject({ code: "TREEEX_NOT_CONFIGURED" });
  });

  it("backs off on 429 and then succeeds", async () => {
    const f = fakeFetch([{ status: 429, body: { detail: { code: "RATE_LIMIT_EXCEEDED" } } }, { status: 429, body: {} }, { status: 202, body: { message_id: "m-2", status: "enqueued" } }]);
    const sleep = vi.fn(noSleep);
    const r = await sendTemplate({ to: "+91", template: "t", variables: [], idempotencyKey: "K" }, { fetcher: f.fn, sleep });
    expect(r.messageId).toBe("m-2");
    expect(f.calls).toHaveLength(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(f.calls.every((c) => headersOf(c)["Idempotency-Key"] === "K")).toBe(true);
  });

  it("retries a 500 once with the same key, then gives up", async () => {
    const f = fakeFetch([{ status: 500, body: {} }, { status: 500, body: { message: "down" } }]);
    await expect(sendTemplate({ to: "+91", template: "t", variables: [], idempotencyKey: "K" }, { fetcher: f.fn, sleep: noSleep })).rejects.toBeInstanceOf(TreeexError);
    expect(f.calls).toHaveLength(2);
  });

  it("does not retry other 4xx and reads Treeex's error code", async () => {
    const f = fakeFetch([{ status: 400, body: { detail: { code: "TEMPLATE_NOT_APPROVED", message: "Template is not approved" } } }]);
    const err = await sendTemplate({ to: "+91", template: "t", variables: [], idempotencyKey: "K" }, { fetcher: f.fn, sleep: noSleep }).catch((e) => e);
    expect(err).toMatchObject({ status: 400, code: "TEMPLATE_NOT_APPROVED", message: "Template is not approved" });
    expect(f.calls).toHaveLength(1);
  });

  it("names the field on a 422", async () => {
    const f = fakeFetch([{ status: 422, body: { detail: [{ loc: ["body", "to"], msg: "invalid phone" }] } }]);
    const err = await sendTemplate({ to: "x", template: "t", variables: [], idempotencyKey: "K" }, { fetcher: f.fn, sleep: noSleep }).catch((e) => e);
    expect(err.message).toMatch(/invalid phone \(body\.to\)/);
  });

  it("reads a message's status and a batch's progress", async () => {
    const m = fakeFetch([{ status: 200, body: { message_id: "m", wa_message_id: "wamid", status: "failed", to_number: "+91", created_at: "2026-11-29T10:00:00Z", error_code: 131026, error_message: "not on WhatsApp", is_retryable: false } }]);
    expect(await getMessage("m", { fetcher: m.fn })).toMatchObject({ status: "failed", errorCode: "131026", isRetryable: false });
    const b = fakeFetch([{ status: 200, body: { batch_id: "b", status: "completed", total: 10, sent: 9, delivered: 8, failed: 1, retryable_failed: 0, error_breakdown: { "131026": 1 } } }]);
    expect(await getBatch("b", { fetcher: b.fn })).toMatchObject({ status: "completed", counts: { total: 10, delivered: 8, failed: 1 }, errorBreakdown: { "131026": 1 } });
  });

  it("sends a batch without saving contacts", async () => {
    const f = fakeFetch([{ status: 202, body: { batch_id: "b-1", status: "running" } }]);
    const r = await sendBatch({ name: "x", template: "t", recipients: [{ to: "+919876543210", name: "A", variables: ["1"] }], idempotencyKey: "K" }, { fetcher: f.fn });
    expect(r.batchId).toBe("b-1");
    expect(f.calls[0].url).toBe("https://api.treeex.in/v1/messages/batch");
    expect(JSON.parse(String(f.calls[0].init.body)).save_contacts).toBe(false);
    await expect(sendBatch({ name: "x", template: "t", recipients: [], idempotencyKey: "K" }, { fetcher: f.fn })).rejects.toThrow(/1 to 50,000/);
  });
});
