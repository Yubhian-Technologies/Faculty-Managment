import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { makeBudget, queueRun, refreshRun, retryFailed, sendQueued, summarizeRun } from "./singleSend";

// Automatic messages sent one by one: queued per student, sent with Template ID + Channel ID and each message's own
// Idempotency-Key, a refusal is FAILED, a network error leaves it queued, statuses read back, Retry Failed re-queues.
process.env.TREEEX_API_KEY = "tx_sk_test";
const t = { template: "period_wise_absence_alert_v1", templateId: "tpl-uuid", channelId: "chan-uuid", languageCode: "en_US", variables: [] };
const planned = [1, 2, 3].map((n) => ({ studentId: `s${n}`, rollNumber: `R${n}`, name: `S${n}`, to: `+9190000000${n}`, variables: [`S${n}`, "1"] }));

function setup(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const db = new FakeFirestore({}) as unknown as FirebaseFirestore.Firestore;
  const run = db.collection("colleges").doc("c1").collection("whatsappRuns").doc("ABSENT_TODAY__2026-12-08");
  const calls: { url: string; body: Record<string, unknown> | null; key: string | null }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: init.body ? JSON.parse(String(init.body)) : null, key: (init.headers as Record<string, string>)["Idempotency-Key"] ?? null });
    return handler(url, init);
  }) as unknown as typeof fetch;
  const budget = makeBudget(60_000, { gapMs: 0, sleep: async () => undefined, call: { fetcher, sleep: async () => undefined } });
  return { db, run, calls, budget };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("one-by-one automatic WhatsApp", () => {
  it("sends each queued message with Template ID + Channel ID and its own key; a refusal fails only that one", async () => {
    let n = 0;
    const { db, run, calls, budget } = setup((url, init) => {
      const body = JSON.parse(String(init.body));
      if (body.to === "+91900000002") return json(400, { detail: { code: "INVALID_PHONE", message: "Bad number" } });
      n += 1;
      return json(202, { message_id: `msg${n}`, status: "enqueued" });
    });
    await queueRun(db, "c1", run, planned);
    const out = await sendQueued(run, t, budget);
    expect(out).toEqual({ sent: 2, failed: 1, stoppedEarly: false });
    expect(calls.map((c) => c.body)).toEqual(planned.map((p) => ({ to: p.to, template_id: "tpl-uuid", channel_id: "chan-uuid", language_code: "en_US", variables: p.variables })));
    expect(calls.map((c) => c.key)).toEqual([0, 1, 2].map((i) => `WA-c1-ABSENT_TODAY__2026-12-08-${i}-a0`));
    const sum = await summarizeRun(run, new Date().toISOString());
    expect(sum.counts).toMatchObject({ total_recipients: 3, queued: 0, sent: 2, failed: 1, pending: 2 });
    expect(sum.batchStatus).toBe("awaiting delivery");
    expect(sum.open).toBe(true);
  });

  it("a network error leaves the message queued for the next tick (same key)", async () => {
    const { db, run, budget } = setup(() => { throw new TypeError("fetch failed"); });
    await queueRun(db, "c1", run, planned);
    const out = await sendQueued(run, t, budget);
    expect(out.stoppedEarly).toBe(true);
    expect((await summarizeRun(run, new Date().toISOString())).counts.queued).toBe(3);
  });

  it("reads delivery back, closes when nothing is on its way, and Retry Failed re-queues a refused message", async () => {
    let n = 0;
    const { db, run, budget } = setup((url, init) => {
      if (init.method === "GET") return json(200, { message_id: url.split("/").pop(), status: url.endsWith("msg1") ? "read" : "delivered" });
      const body = JSON.parse(String(init.body));
      if (body.to === "+91900000002") return json(400, { detail: { code: "INVALID_PHONE", message: "Bad number" } });
      n += 1;
      return json(202, { message_id: `msg${n}`, status: "enqueued" });
    });
    await queueRun(db, "c1", run, planned);
    await sendQueued(run, t, budget);
    expect(await refreshRun(run, budget)).toBe(2);
    let sum = await summarizeRun(run, new Date().toISOString());
    expect(sum.counts).toMatchObject({ delivered: 1, read: 1, failed: 1, pending: 0 });
    expect(sum.batchStatus).toBe("completed");
    expect(sum.open).toBe(false);
    expect(await retryFailed("c1", run)).toEqual({ retried: 0, requeued: 1, skipped: 0 });
    const m = (await run.collection("messages").doc("m00001").get()).data()!;
    expect(m).toMatchObject({ status: "QUEUED", attempt: 1, key: "WA-c1-ABSENT_TODAY__2026-12-08-1-a1" });
    sum = await summarizeRun(run, new Date().toISOString());
    expect(sum.batchStatus).toBe("sending");
  });
});
