---
paths:
  - "src/app/api/upload/*-doc/**"
  - "src/lib/upload/**"
---

# R&D document uploads: the file's bytes decide (28/12/2026, audit item R4)

- **Eight routes** (`api/upload/{consultancy,hackathon,innovation,ipr,phd,research-service,seed-funding,sponsored-project}-doc`) take a PDF, PNG or JPEG of up to 10 MB. Each keeps its OWN `requireCollegeMember(...PUBLICATION_ELIGIBLE_ROLES)` guard (so the route-guard inventory sees it) and then calls `handleRndDocUpload` (`lib/upload/rndDocUpload.ts`); a new R&D upload route must do the same - never copy the old local MIME table.
- **Judged by content** (`lib/upload/documentContent.ts` `validateDocument`): `%PDF-1.x/2.x` with `%%EOF` in the last 2 KB; the full PNG signature + a 13-byte IHDR with a real width / height + the closing IEND; `FF D8 FF` ... `FF D9` (zero padding after the end is tolerated). Empty -> "The file is empty", other bytes (HTML, SVG, scripts, executables) -> "Only PDF, PNG or JPEG files can be uploaded.", truncated -> "damaged or incomplete".
- **Claims only have to agree:** a MIME type that names another format (or one not accepted: text/html, Word ...) or a name extension that does (or is not pdf / png / jpg / jpeg) -> 400 "does not match its name". An empty type, `application/octet-stream` or a name with no extension is not held against a genuine file.
- **Stored type is the proven one:** the object's `contentType` and the path extension come from the bytes (`application/pdf`, `image/png`, `image/jpeg`), never `file.type`, so a file cannot be kept and served as text/html.
- **Size:** refused from the Content-Length header (> 10 MB + 1 MB of multipart overhead) and from the part (> 10 MB) before the file is copied; a body that is not multipart is a 400 (it used to be a 500). Vercel's own request limit (about 4.5 MB) can still answer first on a very large file.
- Path unchanged: `<folder>/<college>/<uid>/<kind>/<uuid>.<ext>`, `kind` from a per-route whitelist else `other`. Response unchanged `{ url }`.
- Tests: `lib/upload/documentContent.test.ts`, `app/api/upload/rndDocs.route.test.ts` (in-memory storage, all eight routes).
