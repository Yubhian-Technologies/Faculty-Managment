---
paths:
  - "src/app/**/import/**"
  - "src/components/**/*"
  - "src/lib/**/*"
  - "scripts/sync-import-templates.mjs"
  - "README.md"
---

# Bulk Import Templates & Google Drive Sync

- Whenever you add a new bulk-import template (`.csv` or `.xlsx` download) or modify an existing template's columns, sheets, or filename:
  1. Register and generate it in `scripts/sync-import-templates.mjs` (`TEMPLATE_SPECS` + `generateAllTemplates`).
  2. Update the **Import Templates Catalog** table in `README.md`.
  3. Verify `npm run templates:check` and `npx vitest run src/lib/import/importTemplates.inventory.test.ts` pass.
  4. Immediately sync the new/updated template and `README.md` to the Google Drive **`Import Templates`** folder (`1U8S42f4qc_6YFI2OradBZqrECyr87DIK`) using `npm run templates:sync -- --only=<template-name>` (add `-- --update` if updating an existing template).
