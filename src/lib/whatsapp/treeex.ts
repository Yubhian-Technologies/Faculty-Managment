// Treeex WhatsApp Business REST API v1 (https://www.treeex.in/treeex-api-skill.md) - a small typed client.
// Base https://api.treeex.in, paths /v1/..., `X-API-Key: tx_sk_...` from TREEEX_API_KEY (server only, never logged).
// Only documented endpoints are used. A 202 means queued, not delivered - read the status endpoints for that.
// Retries: 429 backs off with jitter (no Retry-After is promised); a 500 is tried once more with the SAME
// Idempotency-Key; any other 4xx is final. A known failure is re-sent through the retry endpoints, never a fresh send.

export const TREEEX_BASE_URL = "https://api.treeex.in";
const TIMEOUT_MS = 15_000;
const MAX_429_TRIES = 4;

/** WhatsApp error codes that won't succeed on retry (recipient not on WhatsApp, outside 24h, variable mismatch, billing). */
// 132005 = the message with its values filled in is over WhatsApp's 1,024 characters: resending the same text fails again.
export const PERMANENT_WA_ERRORS = new Set(["131026", "131047", "132000", "130472", "132005"]);

export class TreeexError extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly detail?: unknown) { super(message); }
}

export type MessageStatus = "enqueued" | "sent" | "delivered" | "read" | "failed";
export interface SendResult { messageId: string; status: string; idempotentReplay: boolean }
export interface MessageInfo { messageId: string; waMessageId: string | null; status: MessageStatus | string; to: string; createdAt: string; errorCode: string | null; errorMessage: string | null; isRetryable: boolean | null }
export interface BatchRecipient { to: string; name?: string; variables: string[] }
export interface BatchInfo { batchId: string; status: string; counts: Record<string, number>; errorBreakdown: unknown; raw: Record<string, unknown> }

type Fetcher = typeof fetch;
export interface CallOptions { idempotencyKey?: string; fetcher?: Fetcher; sleep?: (ms: number) => Promise<void>; apiKey?: string }

export const treeexConfigured = () => !!process.env.TREEEX_API_KEY?.trim();

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const backoff = (attempt: number) => 1000 * 2 ** attempt + Math.floor(Math.random() * 400);

/** Treeex's error body: { detail: { code, message, ... } } or { detail: [...] } (422) or { code, message }. */
function readError(status: number, body: unknown): TreeexError {
  const b = (body ?? {}) as { detail?: unknown; code?: string; message?: string; error?: string };
  const d = b.detail;
  if (Array.isArray(d)) {
    const first = d[0] as { loc?: unknown[]; msg?: string } | undefined;
    return new TreeexError(`Treeex refused the request: ${first?.msg ?? "validation failed"}${first?.loc ? ` (${first.loc.join(".")})` : ""}`, status, "VALIDATION_ERROR", d);
  }
  const o = (d && typeof d === "object" ? d : b) as { code?: string; message?: string; error?: string };
  const code = o.code ?? (status === 429 ? "RATE_LIMIT_EXCEEDED" : status === 401 ? "MISSING_API_KEY" : `HTTP_${status}`);
  return new TreeexError(o.message ?? o.error ?? (typeof d === "string" ? d : `Treeex answered HTTP ${status}`), status, code, d ?? body);
}

/** One call. Throws TreeexError for a refusal; a network error / timeout throws as is (outcome unknown - reuse the key). */
export async function treeexFetch<T>(method: "GET" | "POST", path: string, body?: unknown, opt: CallOptions = {}): Promise<T> {
  if (!path.startsWith("/v1/")) throw new Error("Treeex paths start with /v1/");
  const key = (opt.apiKey ?? process.env.TREEEX_API_KEY ?? "").trim();
  if (!key) throw new TreeexError("The WhatsApp (Treeex) API key is not set on the server.", 0, "TREEEX_NOT_CONFIGURED");
  const doFetch = opt.fetcher ?? fetch;
  const sleep = opt.sleep ?? wait;
  let served500 = false;
  for (let attempt = 0; ; attempt++) {
    const headers: Record<string, string> = { "X-API-Key": key, Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (opt.idempotencyKey) headers["Idempotency-Key"] = opt.idempotencyKey;
    const res = await doFetch(`${TREEEX_BASE_URL}${path}`, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store",
    });
    const text = await res.text();
    let json: unknown = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = { message: text.slice(0, 200) }; }
    if (res.ok) return json as T;
    if (res.status === 429 && attempt + 1 < MAX_429_TRIES) { await sleep(backoff(attempt)); continue; }
    if (res.status >= 500 && !served500) { served500 = true; await sleep(1500); continue; }
    throw readError(res.status, json);
  }
}

const str = (v: unknown) => (v == null ? "" : String(v));

/**
 * POST /v1/messages - one approved template to one number (E.164). The template by name (`template`) or by its UUID
 * (`templateId` -> documented `template_id`); `channelId` -> documented `channel_id` (optional: omitted = the
 * workspace's active channel).
 */
export async function sendTemplate(p: { to: string; template?: string; templateId?: string; channelId?: string; languageCode?: string; variables: string[]; idempotencyKey: string }, opt: CallOptions = {}): Promise<SendResult> {
  if (!p.template && !p.templateId) throw new Error("A template name or template id is required");
  const j = await treeexFetch<Record<string, unknown>>("POST", "/v1/messages", {
    to: p.to,
    ...(p.templateId ? { template_id: p.templateId } : { template: p.template }),
    ...(p.channelId ? { channel_id: p.channelId } : {}),
    ...(p.languageCode ? { language_code: p.languageCode } : {}),
    variables: p.variables,
  }, { ...opt, idempotencyKey: p.idempotencyKey });
  return { messageId: str(j.message_id), status: str(j.status), idempotentReplay: j.idempotent_replay === true };
}

/** GET /v1/messages/{id} - where a message is now. */
export async function getMessage(messageId: string, opt: CallOptions = {}): Promise<MessageInfo> {
  const j = await treeexFetch<Record<string, unknown>>("GET", `/v1/messages/${encodeURIComponent(messageId)}`, undefined, opt);
  return {
    messageId: str(j.message_id) || messageId, waMessageId: j.wa_message_id ? str(j.wa_message_id) : null, status: str(j.status),
    to: str(j.to_number), createdAt: str(j.created_at), errorCode: j.error_code != null ? str(j.error_code) : null,
    errorMessage: j.error_message != null ? str(j.error_message) : null, isRetryable: typeof j.is_retryable === "boolean" ? j.is_retryable : null,
  };
}

/** POST /v1/messages/{id}/retry - a FAILED message only (Treeex refuses sent / delivered / read). Never forced. */
export async function retryMessage(messageId: string, opt: CallOptions = {}): Promise<Record<string, unknown>> {
  return treeexFetch("POST", `/v1/messages/${encodeURIComponent(messageId)}/retry`, { force: false }, opt);
}

/** POST /v1/messages/batch - one template to up to 50,000 numbers, each with its own variables. */
/** The template by its UUID (`templateId` -> `template_id`, no name lookup) when given, else by name. A JSON batch has no
 *  channel_id - it goes out from the workspace's active WhatsApp number. */
export async function sendBatch(p: { name: string; template: string; templateId?: string; languageCode?: string; recipients: BatchRecipient[]; idempotencyKey: string }, opt: CallOptions = {}): Promise<{ batchId: string; status: string; idempotentReplay: boolean }> {
  if (p.recipients.length < 1 || p.recipients.length > 50_000) throw new Error("A batch takes 1 to 50,000 recipients");
  const j = await treeexFetch<Record<string, unknown>>("POST", "/v1/messages/batch", {
    name: p.name, ...(p.templateId ? { template_id: p.templateId } : { template: p.template }), ...(p.languageCode ? { language_code: p.languageCode } : {}), save_contacts: false,
    recipients: p.recipients.map((r) => ({ to: r.to, ...(r.name ? { name: r.name } : {}), variables: r.variables })),
  }, { ...opt, idempotencyKey: p.idempotencyKey });
  return { batchId: str(j.batch_id), status: str(j.status), idempotentReplay: j.idempotent_replay === true };
}

const COUNT_KEYS = ["total", "total_recipients", "enqueued", "queued", "sent", "delivered", "read", "failed", "retryable_failed", "pending"];

/** GET /v1/messages/batch/{id} - progress (running / dispatched / completed / failed) and counts. */
export async function getBatch(batchId: string, opt: CallOptions = {}): Promise<BatchInfo> {
  const j = await treeexFetch<Record<string, unknown>>("GET", `/v1/messages/batch/${encodeURIComponent(batchId)}`, undefined, opt);
  const src = (j.counts && typeof j.counts === "object" ? { ...j, ...(j.counts as object) } : j) as Record<string, unknown>;
  const counts: Record<string, number> = {};
  for (const k of COUNT_KEYS) if (typeof src[k] === "number") counts[k] = src[k] as number;
  return { batchId: str(j.batch_id) || batchId, status: str(j.status), counts, errorBreakdown: j.error_breakdown ?? null, raw: j };
}

/** POST /v1/messages/batch/{id}/retry - re-sends only the recipients whose failure is retryable. */
export async function retryBatch(batchId: string, opt: CallOptions = {}): Promise<Record<string, unknown>> {
  return treeexFetch("POST", `/v1/messages/batch/${encodeURIComponent(batchId)}/retry`, { only_retryable: true }, opt);
}
