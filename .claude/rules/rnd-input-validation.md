---
paths:
  - "src/lib/research/inputRules*"
  - "src/lib/research/validateResearchInput*"
  - "src/lib/publications/deriveFlatFields*"
---

# R&D server-side input validation (28/12/2026, audit item R6)

- **Every R&D POST / PATCH** (publications, Ph.D. supervision, research services, seed funding, research profile, citation metrics, consultancy, IPR, hackathons, innovations, sponsored projects, the publications import, the two review `[uid]` routes) answers invalid input with a **400 and a message**, never a 500 or a write. First check: `researchBodyProblem(body, stored?)` (`lib/research/inputRules.ts`): a JSON **object** (null, a list, a number used to throw), at most 400 KB (Firestore's limit is 1 MiB per document; the import allows 4 MB because it saves one document per row), nesting <= 8, text <= 20,000 characters, lists <= 500, no `__proto__` / dotted keys, and no link (any key ending url / link / href) with a scheme other than http(s).
- **Links:** http(s):// or a bare host ("doi.org/10.1000/x") only; `javascript:`, `data:`, `vbscript:`, `file:`, `blob:`, `ftp:`, `mailto:` ... are refused, also when disguised ("java\tscript:", zero-width characters). `unsafeLinkProblem`.
- **Dedicated validators** (`lib/research/validateResearchInput.ts`): `validatePublicationInput` (type, title, authors 1-100 each with a name or - Internal faculty - an Employee ID, ISSN `1234-5678`, indexes, quartile, DOI, month-year dates, links, flat fields), `validatePhdInput` (recognizedSupervisor JNTUK / OTHER, guideStatus SUPERVISOR / CO_SUPERVISOR, scholarName text 1-200, phone, year, dates, amounts, papers / patents <= 100 rows), `validateResearchServiceInput`, `validateSeedFundingInput`, `validateResearchProfileInput` (at least one ID, ORCID format), `validateCitationMetricsInput` (whole numbers 0 - 100,000,000; no Infinity, negatives, decimals, booleans, lists), `validateDecisionInput`, `validateImportRow`. Consultancy, IPR, hackathons, innovations and sponsored projects keep their own completeness validators and get only the generic guard.
- **A value the stored record already holds is never judged again** (`previous`): an old record with an odd ISSN, link or phone can still be corrected on its other fields; only what the request introduces or changes is checked. Same principle as `checkIsbnForSave`. The research profile is an upsert, so it is judged after its stored document is read.
- **Nothing is repaired:** an invalid date is refused. `deriveFlatFields` no longer turns a missing / invalid "Month & Year of Publication" into the CURRENT year - the record carries no `publicationYear` (a book chapter's date is optional), and an edit leaves a stored year as it was. Journals, conferences and text books require a valid date, as the form does.
- Order in a PATCH: authorization (403) first, then these rules, then the decision / edit branches. Numbers must be numbers (a string is never stored in a numeric field); the forms already send numbers or omit the key.
- Tests: `lib/research/validateResearchInput.test.ts` (rules), `app/api/college/researchInput.route.test.ts` (all handlers, in-memory Firestore).
