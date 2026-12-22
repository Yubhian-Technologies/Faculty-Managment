# Certificates: Operations Runbook

Who this is for: whoever supports the Certificates module (Principal / College Admin / VP for setup and revoking, College Office for issuing, the developer on call for data problems). Behaviour described here is what the code does today; see `.claude/rules/certificates.md` for the design.

## 1. Quick health check (read-only)

```
node scripts/audit-certificates-health.mjs                  # every college
node scripts/audit-certificates-health.mjs --college=<id>   # one college
node scripts/audit-certificates-health.mjs --days=5         # how old an unfinished issue must be to be listed
```

It writes nothing. It reports, per college: STUCK, INTERRUPTED, NO REGISTER, NO QR, DUPLICATES (each counted in `ISSUES`) and LEGACY OPEN (information only). `ISSUES: 0` is the healthy answer. Run it after any deploy that touches certificates, and weekly.

## 2. Common situations

| Situation | What it means | What to do |
|---|---|---|
| **A request is waiting and nobody can act** (STUCK) | The step's approver resolved to nobody: the student has no mentor, the section has no class in-charge, the HOD seat is empty, or the named person has left. | Fix the cause (assign the mentor / in-charge / seat). Until then a College Admin can decide any pending step on the approver's behalf (recorded as "<name> (College Admin)"). New requests whose first step has no approver are refused at apply time with "No one is set to approve ...". |
| **An issue stopped part-way** (INTERRUPTED) | The number was reserved on the request but the final write did not finish. | Open the request under To Issue and issue it again. The reserved number is reused, so no number is skipped or repeated. |
| **A certificate was issued by mistake or with wrong details** | Issued certificates are never deleted. | Principal / VP revokes it (a reason of up to 300 characters is required). The register keeps the entry marked revoked and the public QR page then says it is not valid. Then start a fresh request. |
| **A fee was paid online and then refunded** | A full refund removes the payment from the request while it is not yet issued. | The issuer must re-check payment before issuing; issuing is refused when the fee is no longer paid and no office receipt number is typed. |
| **Someone says the QR page shows nothing** | Unknown or mistyped code. | The page only confirms codes that exist. Check the code against the register. The check is limited to 30 per minute per address. |
| **A starter type was edited by mistake** | | Certificate Setup > Reset puts an unused starter type back to the starter version. It is refused once any request uses the type. |
| **No Dues for a whole class** | Started by the College Office, not by students. | Certificates > Start for classes. Students already in progress or already issued (once-only) are skipped and listed. Maximum 2000 students per start. |

## 3. What not to do

- Do not edit `issuedCertificates`, `certificateVerifications` or `certificateCounters` documents by hand. The number counter and the QR record are written together with the register entry; changing one without the others breaks verification or repeats a number.
- Do not delete a certificate type that has requests. Switch it off in Setup instead.
- Do not run any one-off script against production without a dry run first; scripts in `scripts/` default to a dry run.

## 4. What to watch in the logs

Server errors are logged as `[<route name>] <error>` and answered with a fixed message. The certificate routes to watch:

- `certificate-requests/...` (apply, decide, issue)
- `college/certificates/file GET` (documents and attachments)
- `public/certificate-verify GET` (the QR check)
- `upload/certificate...` (uploads)

A burst of 409 responses on decide / issue usually means two people acted on the same request at once and is harmless; a rising 500 count on any of them is not.

## 5. Backups

`certificateCounters` (the next number per format) and `certificateVerifications` (the public QR records) cannot be rebuilt from the requests alone. Make sure the Firestore backup / export covers them together with `colleges/*/issuedCertificates` and `colleges/*/certificateRequests`.

## 6. After a deploy

1. `npx vitest run src/lib/certifications src/app/api/public/certificate-verify`
2. `node scripts/audit-certificates-health.mjs` and check `ISSUES: 0`.
3. On a test college: apply, approve, issue, open the QR link, revoke, open the QR link again.
