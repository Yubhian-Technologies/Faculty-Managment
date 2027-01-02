---
paths:
  - "src/app/(dashboard)/library/**"
  - "src/lib/budget/indentRaiser.ts"
  - "src/app/api/college/indent-requests/**"
  - "src/app/api/college/finance-purchase-clearance/**"
---

# Library modules: Indents, Purchase Clearance, Circulars, Holidays, Visitor Passes

- `LIBRARY` raises and follows indents and purchase clearance for department "Library" only (the Library budget unit), on the HOD screens re-exported under `/library` (`useRaiserBase` picks the links).
- `lib/budget/indentRaiser.ts` decides the raiser: department "Library" -> `/library` links, "Librarian" in history and alerts; anything else -> HOD. In `indent-requests/[id]` the `LIBRARY` role runs the HOD steps (`effectiveRole`).
- Holidays are read-only; Visitor Passes is the shared `/visitor-passes` page; Circulars: see `circulars-notices-letters.md`.
