---
paths:
  - "src/app/*/exam-cell/cea/**"
  - "src/app/*/panel/cea/**"
  - "src/app/*/student/cea/**"
  - "src/app/api/college/cea/**"
  - "src/lib/cea/marks*"
  - "src/lib/cea/paper*"
  - "src/lib/cea/rules*"
  - "src/lib/exams/sectionRoster*"
---

# CIE - Continuous Internal Evaluation (R26 onward; was "CEA")

- **Name:** shown everywhere as CIE / "Continuous Internal Evaluation". Code, collections (`ceaSettings`, `ceaPlans`, `ceaMarks`), routes (`/api/college/cea/*`, `/exam-cell/cea` ...), the paper part id `"CEA"` and audit actions keep the old name - nothing stored was renamed. Started paper sets show the CIE part's name through `withCurrentNames` (a part with `cea` always gets "CIE - Unit n"); a finalized (printed) copy keeps its own.

- **Settings** (Exam Cell > Mid Configuration > CEA, `colleges/{c}/ceaSettings/{courseKey}__{REG}`, `lib/cea/rules.ts`): per course + regulation (never "ALL"): on/off, `unitMarks` (10), assessment `types` (WRITTEN always there), `paperMinutes`. A with-Mid CEA paper's max marks = `unitMarks`; the setter decides its questions and the marks of each (a faculty-decides part). Applies to Mid-exam subjects (`isMidBankSubject`) of that course + regulation (`ceaSubjects`).
- **Plan** (`colleges/{c}/ceaPlans/{subjectId}`, `cleanCeaPlan`; HOD > CEA / Exam Cell > CEA, `api/college/cea/subjects`, `cea/plans/[subjectId]`): the Subject Department HOD (same rule as the syllabus, `syllabusRoleOf`) or the Exam Cell plans every unit of the FROZEN syllabus: type + `CLASS` | `MID{n}`; a with-Mid unit is always WRITTEN; at most one unit per Mid. Once a Mid's paper is printed (`printedMids`: a finalized `midPaperChoices` of the subject), which unit goes with that Mid can't change (409).
- **With-Mid CEA paper** (`lib/cea/paper.ts`): added to the Mid setter's paper set as the last part (`id: "CEA"`, `flexible`, `maxMarks: unitMarks`, `cea: { unit, minutes }`; every question on that unit - `unitOfQuestion` returns `cea.unit`, no unit picker) at start (`mid-question-banks` POST, `ceaPartForMid`) and in `livePaperLayout`, so a plan change reaches a started set as a pattern change (`remapQuestions` drops questions written for another unit -> the setter clears them first). No plan yet = `NO_CEA_PLAN` setup issue. It never counts in the Mid: `patternMax` skips it, `questionSheetsFor` uses `withoutCea`; the Mid's time = pattern minutes - CEA minutes (`midMinutes`, `defaultPartHeaders`). Printing: `paperSetHtmls` = the Mid paper + the CEA paper as its own paper (own header "CONTINUOUS EVALUATION (WITH MID-n)", numbered from 1); used by the preview, downloads and the finalized print.
- **Marks** (`colleges/{c}/ceaMarks/{assignmentId}__U{unit}`, Faculty > CEA Marks `/panel/cea`, `api/college/cea/marks`, `[sheetId]` PATCH SAVE / SUBMIT / REOPEN; pure `lib/cea/marks.ts`, server `marksServer.ts`): one sheet per teaching assignment + unit, roster from `lib/exams/sectionRoster.ts` (shared with internal marks). In class: 0..unitMarks (halves) or Absent (= 0) + the date held; with-Mid: per question from the printed CEA part (`ceaQuestionSheet`), else one number. **Internal marks:** the Exam Cell links one component "From CEA" (`ExamConfigComponent.cea`, exam-configurations PATCH `{ cea: true }`); its value = SUBMITTED units added up over every planned unit and scaled to the component max (`ceaComponentValues`, `scaleToComponent` rounding) - written on load / every save of the batch and on each CEA submit (`syncCeaIntoInternal`), never taken from the client. Once the section's internal marks are SUBMITTED, CEA sheets can't change.
- **Views:** students `/student/cea` (`GET student/me/cea`, own record from the session; sheets matched by course + section + branch incl. `secondaryDepartment`; only SUBMITTED units show marks, Absent = 0). HOD / Exam Cell `CEA` page = Plans + **Marks by section** (`GET cea/sections`: current teaching assignments of planned subjects - HOD scoped to `editableDepartmentNames`, Exam Cell / Principal / VP all - with each unit's status); a sheet opens read-only via `GET cea/marks/[sheetId]` (its faculty, an HOD of its department, Exam Cell, Principal / VP).
