---
paths:
  - src/lib/pdf/**
---

# PDF / resume links: only safe http(s) (28/12/2026, audit item R7)

- Every stored link or image in the R&D resume HTML (`lib/pdf/resumeTemplate.ts`: publication `driveLink`, education `certificateUrl`, uploaded `resumeUrl`, `docLinkRow`, profile photo) goes through `lib/pdf/safeLink.ts`: `safeAnchor` / `safeHttpUrl` / `safeImageSrc` / `escAttr`. Never put a stored value into an `href` / `src` with `esc()` (it does not escape quotes and does not check the scheme).
- Allowed: http(s) and bare hosts (made https). Refused: javascript:, data:, vbscript:, file:, blob:, ftp:, mailto:, disguised schemes (tab / zero-width), malformed (`http:evil`, `https:///x`), spaces, quotes, `<>`, user:pass@, > 2048 chars. An unsafe link is left out (the entry still renders); an unsafe photo becomes the initials avatar. Photos may also be small base64 PNG / JPEG / WebP / GIF (never SVG).
- Not covered: `candidateProfileTemplate.ts` own `certificateUrl` href and other templates; `htmlToPdf.ts` annotation filter (`startsWith("http")`).
- Tests: `lib/pdf/safeLink.test.ts`.
