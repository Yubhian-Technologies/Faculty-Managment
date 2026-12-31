---
paths:
  - "src/app/api/college/students/**"
  - "src/app/api/public/student-profile-verify/**"
  - "src/lib/pdf/studentProfileTemplate*"
  - "src/lib/studentProfile/access*"
  - "src/lib/studentProfile/assemble*"
  - "src/lib/studentProfile/cie*"
  - "src/lib/studentProfile/studentProfile*"
---

# Student Profile PDF (full record + QR verify)

- **Who:** HOD (+ Department Office) for their students (`loadHodStudentScope().canManage`), the student's mentor (`mentorUid`), Principal / VP / College Admin, T&P, Placement Department - every student of the college (`lib/studentProfile/access.ts` `profileViewerOf`; anyone else 404). Buttons: `DownloadProfileButton` on `StudentQuickPanel` (HOD, Principal / VP; College Office page only for a College Admin login) and `MenteeProgress`; T&P / Placement get **Student Profiles** (`/t-and-p|/placement-dept/student-profiles`, `GET /api/college/students/profile-search?q=` - Regd. No exact or name prefix, minimal fields).
- **Data:** `GET /api/college/students/[id]/profile` -> `loadStudentProfile` (`lib/studentProfile/assemble.ts`, each part in `safe()` - a failed part is listed in `missing`, never fails the PDF): roster groups (`buildOwnProfileGroups`, **minus "Bank & Documents"** - no Aadhar / ration / bank), PUBLISHED results + active / cleared backlogs (`loadMenteeResults`), SUBMITTED internal + FROZEN Mid marks (`loadMenteeInternalMarks`), no CIE marks (on screen or in the PDF; `lib/studentProfile/cie.ts` now serves only `student/me/cea`), semester-wise attendance (`computeStudentAttendanceWindows`, DOJ) + the current semester subject-wise, `lifecycleEvents`, mentoring entries `visibleToStudent({self:true})` (no notes / remarks / meeting details - only the meeting count), issued certificates, permissions (`payload.studentUids`), fee accounts + `feeStandingOf`.
- **PDF:** `lib/pdf/studentProfileTemplate.ts` (browser, `renderHtmlToPdf`, letterhead, photo via the image proxy, QR). **QR:** each download writes `studentProfileVerifications/{code}` (10 chars; name, Regd. No, course / branch / year, CGPA as printed, date, who) and audit `STUDENT_PROFILE_DOWNLOADED`; public `/verify-profile/[code]` (`PUBLIC_PATHS`, `api/public/student-profile-verify/[code]`, rate-limited). Tests `lib/studentProfile/studentProfile.test.ts`.
- **On screen:** the student page (`StudentDetailsPage`, HOD / Principal / College Office) has tabs (`components/studentProfile/StudentProfileTabs.tsx`) fed by `GET students/[id]/profile-view?part=` - ONE section per request, loaded when its tab opens; no QR / audit. Same viewers as the PDF plus College Office (no Counselling); Documents keep the documents route's roles (`lib/studentProfile/view.ts`). Section loaders are shared with the PDF (`lib/studentProfile/parts.ts`). Attendance reads one semester at a time and reuses department totals for 5 min.
- **PDF:** `lib/pdf/studentProfileTemplate.ts` (browser, `renderHtmlToPdf`, letterhead, photo via the image proxy, QR). **QR:** `studentProfileVerifications/{code}`, the code an HMAC of the recorded figures, issuer and date (same profile, same day = same record); the browser keeps the fetched profile 2 minutes (`lib/studentProfile/clientCache.ts`) (10 chars; name, Regd. No, course / branch / year, CGPA as printed, date, who) and audit `STUDENT_PROFILE_DOWNLOADED`; public `/verify-profile/[code]` (`PUBLIC_PATHS`, `api/public/student-profile-verify/[code]`, rate-limited). Tests `lib/studentProfile/studentProfile.test.ts`.
