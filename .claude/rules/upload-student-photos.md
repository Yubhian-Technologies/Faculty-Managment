---
paths:
  - "src/app/api/college/students/photos/match/**"
  - "src/app/api/college/students/photos/upload/**"
  - "src/components/students/StudentPhotoUpload*"
  - "src/lib/students/photoUpload*"
---

# Upload student photos (College Office > Students > Import > "Upload photos")

- A folder (or many files) of photos named by Regd. No (`rollFromFileName`: extension, spaces and a " (1)" suffix dropped, upper-case). `POST /api/college/students/photos/match {names}` (COLLEGE_OFFICE, writes nothing): each file -> MATCHED (student, branch, year, section, `hasPhoto`) | NO_STUDENT | SEVERAL_STUDENTS | REPEATED_FILE; a name matching nobody is retried with a letter I / L / O read as 1 / 0 (`lookAlikeRolls`, only when exactly one student fits and no other file has that Regd. No) and shown "read as".
- `POST /api/college/students/photos/upload` (multipart studentId, file, replace "1"): refuses a student who has a photo unless replace (409 `HAS_PHOTO`); re-encodes with `sharp` (direct dependency) to 400 px wide JPEG, **no EXIF / GPS**, saves `profile-photos/student_<id>_<ts>.jpg` and sets `students/{id}.profilePhotoUrl` + `users/{uid}` + `systemUsers/{uid}` in one batch; audit `STUDENT_DETAILS_UPDATED` (via "Upload Photos"). The page (`components/students/StudentPhotoUpload.tsx`) shrinks each photo to <= 800 px in the browser first, uploads 4 at a time, filters (Ready / Already Have a Photo / Not Matched / Uploaded / Failed) and exports the not-uploaded list (CSV). Rules `lib/students/photoUpload.ts` (tests).
