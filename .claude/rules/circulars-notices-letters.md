---
paths:
  - "src/app/*/circulars/**"
  - "src/app/*/documents/**"
  - "src/app/api/college/official-documents/**"
  - "src/components/documents/**"
  - "src/lib/officialDocuments/**"
  - "src/lib/pdf/officialDocumentTemplate*"
---

# Circulars, Notices and Letters (College Office composes, Principal approves, in-app delivery)

- **Replaced the old circulars module** (subject + free-text body, Message From, Principal-granted send permission; deleted 12/2026 - `scripts/delete-old-circulars.mjs` removes its data, dry run by default). Exam Cell's `exam-circulars` is a separate module and untouched.
- **Document:** `colleges/{c}/officialDocuments/{id}` (`types/officialDocument.ts`): `kind` CIRCULAR | NOTICE | LETTER, `status` DRAFT -> PENDING_APPROVAL -> APPROVED -> PUBLISHED (RETURNED / WITHDRAWN), `blocks[]` (heading, paragraph, bullets, table with add / remove rows and columns, image - same for all three kinds), `letter` fields (From, To, Through, Salutation, Subject, Closing, Regards) for a Letter, `signatory`, and two recipient specs `to` / `copyTo` with their printed `toLabels` / `copyToLabels`. `version` = optimistic concurrency (409 `STALE`). Pure rules `lib/officialDocuments/rules.ts` (caps: 60 blocks, 40 x 12 table, images only from our Storage), tests `rules.test.ts`.
- **Who:** only the College Office (a College Admin holds that side too) composes, edits, deletes, sends for approval, publishes and withdraws; the Principal / VP can only read, approve or return (they never write or edit) (remarks required; a College Admin acts as Principal, name "<name> (College Admin)"). Roles in `lib/officialDocuments/roles.ts`. Page: `/principal/circulars` (`DocumentsAdmin`; the College Office reaches it through `OFFICE_VIEW_PAGES`, authoring is guarded by the API only). Recipients read at `/documents` and `/documents/[id]` (`DOCUMENTS_PATH`, open to every login in `proxy.ts`; the API decides what each sees). Old `/circulars/[id]` links redirect.
- **Letterhead is never typed in:** `lib/pdf/officialDocumentTemplate.ts` prints logo, name, affiliation and address from `/api/college/info` (VIT and VWU differ by their own records), Ref. No. and Date, the type and title, the blocks, then sender name + designation, **To** and **Copy to**. One renderer feeds the preview and the PDF (`downloadDocumentPdf`). Every typed value is escaped.
- **Ref. No.** is typed by the College Office in the editor (`refNo`, up to 80 characters, printed as typed); it is required to send for approval and to publish. Nothing is numbered automatically (the old `officialDocumentCounters` are unused).
- **Recipients** (`lib/officialDocuments/recipients.ts`, choices from `GET official-documents/options` = the college's own roles, departments, years and courses; nothing hardcoded): whole roles; Faculty / Staff (teaching - optionally only some roles such as HOD - or supporting, Technical / Non-Technical via `supportingStaff.staffCategory`, optional departments); Students by department (primary or secondary), year, course and Hostellers / Day Scholars (`students.hosteller`; Regular and Detained; students with no login are counted, not reached). `POST official-documents/recipients/preview` counts before sending. Each of To / Copy to has its own print layout (`RecipientSpec.layout`: INLINE = names joined with " / ", the default, or STACKED = one below the other). Delivery is **in-app only**: a bell notification at publish (`DOCUMENT_PUBLISHED`) plus the inbox, which is worked out when read (`personMatches`) - nothing per person is stored. Principal / VP / Office see every document.

- **Bold / underline:** paragraph, heading, list and table text accept `**bold**` and `__underline__` marks (B / U buttons or Ctrl+B / Ctrl+U in `BlockEditor`); `rich()` in the template turns them into tags after escaping.
- **Students** see no Download PDF / Print buttons on a document.
