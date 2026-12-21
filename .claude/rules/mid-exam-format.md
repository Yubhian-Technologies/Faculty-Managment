---
paths:
  - "src/app/*/student/mid-marks/**"
  - "src/app/api/college/mid-exam-formats/**"
  - "src/app/api/college/mid-marks-sheets/questions/**"
  - "src/app/api/college/mid-marks-sheets/upload/**"
  - "src/app/api/college/student/me/mid-marks/**"
  - "src/lib/exams/questionMarks*"
  - "src/lib/midMarks/format*"
---

# Mid exam format (Descriptive + Quiz + Activity), Exam Cell file upload, CO per question (VWU)

- **Format** (`colleges/{c}/midExamFormats/{courseKey}__{REG|ALL}`, Exam Cell > Mid Configuration > Marks > "Mid Exam Format", `GET/PUT/DELETE /api/college/mid-exam-formats`, pure `lib/midMarks/format.ts`, server `formatServer.ts`): components QUESTIONS (n questions x marks, choice OR_PAIRS | ANY k | ALL), ITEMS (n items x marks, scaled to max, half up - Quiz 20 -> 10), MARK (one number); `subjectFormats[subjectId]` = a subject's own list (Engineering Drawing: Descriptive 30 + Day to Day Work 20). Subject -> own list -> its regulation's format -> the course's ALL. No format = the printed-paper flow, unchanged. A change that would reshape a sheet with marks is refused (409).
- **Sheets** are the Faculty Mid Marks sheets (`midMarksSheets/{assignmentId}__m{mid}`) with `format` {components, questions per QUESTIONS part: `{no, parts: ["A","B"], cos: [..per box]}`} and `sheet.source = "FORMAT"` (`sheetFromFormat`; `SheetPart.keys/groups/groupMax/items`, `SheetColumn.co` in `lib/exams/questionMarks.ts`: parts add up into their question (<= marks each, `groupError`), then the choice rule). Entries carry `abParts` (AB per component; AB everywhere = `absent`); complete = every part has a mark or is AB. Written by `formatSheets.ts writeFormatSheet` only.
- **Questions & COs (Exam Cell only)**: `GET/PUT /api/college/mid-marks-sheets/questions` (Mid Marks overview "Set Questions" / "Questions & COs" per section, sheet page button; `MidQuestionsEditor`; Copy to other sections). Questions lock once marks exist; COs change any time (never marks). CO choices = the FROZEN syllabus COs, else CO1-6. **CO pending** = written boxes without a CO (`coPendingCount`) - badge / filter on the overview and progress, never blocks anything.
- **Upload** (`POST /api/college/mid-marks-sheets/upload`, `MidFilesUploadDialog` "Upload Mid Files" on the overview; pure `fileUpload.ts`): the college's own workbooks - one per subject per section, a sheet per component named like it, "Student Registration No | Name | Subject Code | Subject Name | Q1 | Q2(A) ... | Total (30)"; "-" = not attempted, AB = absent. Subject from Subject Code (must be in the Mid's plan), section from a sample of Regd. Nos (`rollNumberUpper`, else `rollNumber`) -> the subject's teachingFor rows -> that section's roster only. Errors (file skipped whole): unknown / other-section student, mark > max, parts > question, **our total != the file's Total column**, missing component sheet, FROZEN sheet. Preview writes nothing; apply (5 files a call from the page, server cap 10) -> SUBMITTED + `enteredBy`, history UPLOADED, audit `MID_MARKS_FILE_UPLOADED`. Then Freeze (existing) -> students see it.
- **Students**: `/student/mid-marks`, `GET /api/college/student/me/mid-marks` - FROZEN sheets of their section only (per component + question-wise with CO). Menu item needs a `navConfig.ts` entry (protected - not added yet).
- Faculty entry next time: the Faculty Mid Marks page (`midMarksPage` on) lists a format subject once the Exam Cell set the section's questions. Verified on VWU's 95 Mid 1 files (5,640 rows, every total matches); 26BV1A06178 (IT_C) is missing from VWU students.
