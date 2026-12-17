// The CCAvenue account form, checked and turned into what is stored (keys sealed). Shared by the
// college fees account (api/college/payments/settings) and the exam fee account (Super Admin).
import { paymentSecretConfigured, sealSecret } from "./secretBox";
import { PaymentError } from "./server";
import type { CcavenueSettings } from "@/types";

export function buildCcavenueSettings(input: unknown, cur: CcavenueSettings | null, actor: string): { next: CcavenueSettings; workingKeyChanged: boolean } {
  const body = (input ?? {}) as { enabled?: unknown; env?: unknown; merchantId?: unknown; accessCode?: unknown; workingKey?: unknown; apiKeys?: unknown };
  const merchantId = String(body.merchantId ?? "").trim();
  const accessCode = String(body.accessCode ?? "").trim();
  const workingKey = String(body.workingKey ?? "").trim();
  const env = body.env === "LIVE" ? "LIVE" : "TEST";
  const enabled = body.enabled === true;
  if (merchantId && !/^\d{1,20}$/.test(merchantId)) throw new PaymentError("The Merchant ID is a number");
  if (accessCode && !/^[A-Za-z0-9]{6,40}$/.test(accessCode)) throw new PaymentError("The Access Code looks wrong - copy it again from the CCAvenue dashboard");
  if (workingKey && !/^[A-Za-z0-9]{16,64}$/.test(workingKey)) throw new PaymentError("The Working Key looks wrong - copy it again from the CCAvenue dashboard");
  if (workingKey && !paymentSecretConfigured()) throw new PaymentError("Online payment isn't set up on the server yet (PAYMENT_CONFIG_SECRET) - ask the administrator", 503);

  const workingKeyEnc = workingKey ? sealSecret(workingKey) : cur?.workingKeyEnc;
  // Extra API keys per whitelisted proxy IP: { label, accessCode, workingKey? } - a blank key keeps the saved one
  // of the same access code. Left out = keep them as they are.
  let apiKeys = cur?.apiKeys ?? [];
  if (Array.isArray(body.apiKeys)) {
    if (body.apiKeys.length > 5) throw new PaymentError("At most 5 extra API keys");
    apiKeys = (body.apiKeys as { label?: unknown; accessCode?: unknown; workingKey?: unknown }[]).map((k, i) => {
      const label = String(k?.label ?? "").trim().slice(0, 60) || `Key ${i + 1}`;
      const code = String(k?.accessCode ?? "").trim();
      const key = String(k?.workingKey ?? "").trim();
      if (!/^[A-Za-z0-9]{6,40}$/.test(code)) throw new PaymentError(`${label}: the Access Code looks wrong`);
      if (key && !/^[A-Za-z0-9]{16,64}$/.test(key)) throw new PaymentError(`${label}: the Working Key looks wrong`);
      if (key && !paymentSecretConfigured()) throw new PaymentError("Online payment isn't set up on the server yet (PAYMENT_CONFIG_SECRET) - ask the administrator", 503);
      const enc = key ? sealSecret(key) : cur?.apiKeys?.find((x) => x.accessCode === code)?.workingKeyEnc;
      if (!enc) throw new PaymentError(`${label}: enter its Working Key`);
      return { label, accessCode: code, workingKeyEnc: enc };
    });
  }
  if (enabled && (!merchantId || !accessCode || !workingKeyEnc)) throw new PaymentError("Enter the Merchant ID, Access Code and Working Key before turning online payment on");
  const next: CcavenueSettings = {
    enabled, env, merchantId, accessCode, ...(workingKeyEnc ? { workingKeyEnc } : {}), apiKeys,
    updatedAt: new Date().toISOString(), updatedByName: actor,
  };
  return { next, workingKeyChanged: !!workingKey };
}
