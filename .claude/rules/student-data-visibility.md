---
paths:
  - "src/lib/students/visibility*"
  - "src/app/api/college/settings/student-visibility/**"
  - "src/app/api/studentVisibility.inventory.test.ts"
  - "src/components/students/StudentDataVisibilityCard.tsx"
---

# Student Data Visibility (the Principal chooses which student details each role sees)

- **Setting:** `colleges/{c}/settings/studentDataVisibility` {hidden: {column: field ids}, version: 2, updatedBy, updatedByName, updatedAtMs}. Card on Principal > Settings > General (VP view only) - sections start closed, Expand / Collapse All, field search, Select / Clear All, Visible / Hidden chips per field, an All / Some / None meter per section and per role in the header, which stays in view while the list scrolls (`max-h-[70vh]`); `GET/PUT /api/college/settings/student-visibility` (PUT Principal / College Admin only, audit `STUDENT_DATA_VISIBILITY_CHANGED`).
- **Nothing saved = nothing changes.** Every surface keeps its old rule (lists: `listProjection.ts`; elsewhere the full record). Once saved, the choice applies everywhere, including screens that showed more before. The card starts from `defaultHidden()`.
- **Rules** (`lib/students/visibility.ts`, pure): every student field, under 8 sections (a tick per field and per section; follow-up details go with their Yes/No question), x columns HOD, Faculty (PANEL_MEMBER), Library, T&P / Placement, Exam Cell, Hostel (AO, wardens), Other Staff. Principal, VP, College Office, Super Admin always see everything. Name, Regd. No, course, department, core department, year, section, status, photo, regulation, batch and lab batch are never hidden. A document with no `version` holds the old group ids and is read through `storedHidden`.
- **Server** (`visibilityServer.ts`): `hiddenKeysFor` (null = leave as before), `visibleRecord`, `studentListProjector`. A failed settings read throws: a restriction is never skipped. Shared 60 s on Vercel, expired on save.
- **Applied to:** students list / export, student page, profile PDF (column by viewer), counselling profile + record, parent details, HOD overview mobile, certificate request student, lab batches, student permission search, hostel detail + lists, sports, functional unit roster, location college browse.
- **Writes:** a role can't change a detail hidden from it (student page PATCH, parent details, counselling record): the key is dropped before validation.
- **Not covered:** the wording of an issued certificate (an official document), answers a student typed into a forum registration form, server-side WhatsApp / payment use of numbers, the student's own pages.
- **New route that reads students:** apply the policy, or list it in `app/api/studentVisibility.inventory.test.ts` with why.
