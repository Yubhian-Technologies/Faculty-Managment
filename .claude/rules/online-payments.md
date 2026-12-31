---
paths:
  - "src/app/*/accounts/payments/**"
  - "src/app/*/student/payments/**"
  - "src/app/api/college/payments/**"
  - "src/app/terms/**"
  - "src/lib/payments/terms*"
  - "src/components/payments/*PaymentTerms*"
  - "src/app/api/cron/payment-status/**"
  - "src/app/api/public/ccavenue_response/**"
  - "src/lib/payments/ccavenue*"
  - "src/lib/payments/ccavenueApi*"
  - "src/lib/payments/liveCheck*"
  - "src/lib/payments/payments*"
  - "src/lib/payments/proxyPost*"
  - "src/lib/payments/server*"
  - "src/lib/payments/settle*"
---

# Online payments (CCAvenue, one merchant account per college)

- **Who:** the location **Accounts** login (`ACCOUNTS`) + Super Admin manage a college's payments (`requirePaymentsManager` in `lib/payments/server.ts`: `?collegeId=` must be in their location). Page `/accounts/payments` (college picker, CCAvenue account card, payments list + export, record refund). Students pay from Certificates > My requests ("Pay Rs. X online"); result at `/student/payments/[id]`, list `/student/payments`.
- **Payment terms:** each college's own document (`lib/payments/terms.ts`; only VWU has one). Public page `/terms/payments/[slug]` with the original PDF to download (`public/terms/`); every Pay button (fees dialog, exam fees, certificate request, counter QR `/pay`) goes through `usePaymentTerms(collegeId).confirm`, which opens the terms with an unticked "I accept" box before the payment starts (screen only - the acceptance is not stored); a college without terms pays straight away. A new Pay button uses it too.
- **Account:** `colleges/{c}/paymentSettings/ccavenue` {enabled, env TEST|LIVE, merchantId, accessCode, workingKeyEnc} - the Working Key is sealed with AES-256-GCM by `PAYMENT_CONFIG_SECRET` (env, >= 32 chars; without it no key can be saved and online payment stays off) and never returned to a browser (`GET/PUT /api/college/payments/settings`).
- **Flow:** `POST /api/college/payments/ccavenue/start` (STUDENT, own certificate request with a fee, not paid, IN_PROGRESS / PENDING_ISSUANCE / RETURNED) writes `colleges/{c}/payments/{orderId}` INITIATED with the request's own fee and returns the encrypted request (`lib/payments/ccavenue.ts`: AES-128-CBC, key = MD5(Working Key), IV 0..15, hex) for the browser to post to CCAvenue. CCAvenue posts `encResp` to `POST /api/public/ccavenue_response/[collegeId]` (public - reviewed exemption; trusted only because it decrypts with that college's key) -> `settlePayment` (`lib/payments/settle.ts`, one transaction, idempotent; `decideSettlement` is the pure rule: same order + amount + currency + college, a paid payment never changes) sets SUCCESS / FAILED / ABORTED and on SUCCESS the request's `feePaid`. Paid twice -> the second is SUCCESS + `needsRefund`. Redirect URLs use `APP_URL` (else the request origin).
- **Issue:** a request with `feePaid` needs no typed receipt (`issueConfigured` uses "Online - CCAvenue <tracking id>"); paying at the office with a typed receipt still works.
- **Refunds:** made in the CCAvenue dashboard, then recorded by Accounts (`POST /api/college/payments/[id]/refund` {amount, reference, reason}; never more than paid; full refund -> REFUNDED and, while not ISSUED, `feePaid` removed); student notified (`PAYMENT_REFUNDED`). Or, with the proxy, `via: "CCAVENUE"` refunds through CCAvenue's Refund API (claimed first with `refundPending` + a fixed refund ref per refund number, so a double click / retry can't refund twice).
- **Static IP only for payments:** CCAvenue's Order Status / Refund APIs (`lib/payments/ccavenueApi.ts`, v1.2 JSON) accept whitelisted IPs only, so they ALWAYS go through `PAYMENT_PROXY_URL`, or directly when `PAYMENT_STATIC_EGRESS=vercel` (the project has Vercel Static IPs on - every outgoing call leaves from the whitelisted IPs) (e.g. QuotaGuard Static `http://user:pass@host:port`; `lib/payments/proxyPost.ts`, HTTP CONNECT tunnel + TLS to CCAvenue, no extra package). CCAvenue may give each whitelisted proxy IP its own Access Code + Working Key: `CcavenueSettings.apiKeys` (sealed, Accounts > Payments > "API keys for the static IPs"); `callApi` tries the website pair, then each of those, until one is accepted (a refused call changes nothing; a network error stops). Nothing else in the app uses it; without it these features stay off (UI falls back to dashboard + record). Status check: Accounts "Check status", student "Check again" (own, once a minute), and `POST /api/cron/payment-status` every 15 min (`functions` `paymentStatusSweep`, Bearer CRON_SECRET; INITIATED 3 min - 7 days, <= 60 per run), and the **Fees > Collect QR (counter payment)**: its 4-second poll (`counterStatus`) also asks CCAvenue directly at most every 15 s while unpaid and up to 30 min past the QR expiry (`counterNeedsLiveCheck`) - a UPI-app payment often never brings the browser back to the return address - all through `checkPaymentStatus` -> `settlePayment`.
- **Student side, same live check** (`lib/payments/liveCheck.ts`: `needsLiveCheck` / `ownPaymentNeedsLiveCheck` / `liveCheckPayments`, at most every 15 s per payment, 3 per request, for 2 hours after it started; needs the proxy / static egress): `GET payments/my` and `GET student/me/fees` ask CCAvenue about the student's own INITIATED payments before answering; Student > Fees shows each unconfirmed payment (`pendingPayments`) and re-asks every 5 s until it settles (receipt + balance appear), the result page `/student/payments/[id]` polls the same way ("Confirming your payment"). The sweep stays the safety net.
- Tests: `lib/payments/payments.test.ts`, `lib/payments/ccavenueApi.test.ts`.
