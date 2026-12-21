---
paths:
  - "src/app/*/academics/feedback-questions/**"
  - "src/app/*/hod/subject-feedback/**"
  - "src/app/*/panel/feedback/**"
  - "src/app/*/principal/subject-feedback/**"
  - "src/app/*/student/feedback/**"
  - "src/app/api/college/subject-feedback/student/**"
  - "src/components/hiring/InterviewFeedbackList*"
  - "src/lib/subjectFeedback/rules*"
---

# Student feedback on faculty (subject-wise)

- **Three ways to open a form** (`colleges/{c}/feedbackForms/{id}`, `kind`): **HOD** (`/hod/subject-feedback` > Open Feedback: subject -> sections of their department, `canHodEditDepartment` on the section), **Faculty** (`/panel/feedback` > Open Feedback: their own subjects), **Principal / VP** (`/principal/subject-feedback` > Open College Round: course / year / department filters, every subject taught now). Targets = CURRENT section-scoped teaching assignments (`assignmentSemesterClassifier`; isPast, "not in teaching load" and NON_TEACHING left out). One open form per subject + section (409 `ALREADY_OPEN`; a college round leaves those out). Opener or Principal / VP may Close Now / Extend (<= 60 days). Students of the sections (and the faculty, when someone else opened it) are notified (`SUBJECT_FEEDBACK_OPEN`).
- **Named or Anonymous** (chosen per form): named responses carry `student {id, rollNumber, name}`; anonymous ones carry NO student field and only the `day` (no time), and a separate receipt `feedbackReceipts/{form}__{assignment}__{student}` (no answers) is created in the SAME transaction as the response - so nobody can submit twice and nobody (faculty, HOD, Principal) can see who wrote what. An anonymous result shows figures only from `MIN_ANONYMOUS_RESPONSES` (5) answers.
- **Questions:** one college set `colleges/{c}/settings/subjectFeedback` (each rated 1-5, + optional comment <= 500), set by Principal / VP (Questions tab) or Academics (`/academics/feedback-questions`); missing = `DEFAULT_QUESTIONS`; a form snapshots the questions when opened.
- **Students:** `/student/feedback` (`GET/POST /api/college/subject-feedback/student`) - open forms for their current section (`findOwnStudent` + `findCurrentSectionDoc`), Regular students only, each subject once.
- **Results** (`GET .../results?view=mine|department|college`): faculty their own targets, HOD their departments (+ "My Subjects"), Principal / VP all; per question average + 1-5 spread, overall, comments, named rows; Excel export. Rules pure in `lib/subjectFeedback/rules.ts`, server `server.ts`, guards `http.ts` (`requireFeedbackStaff` / `requireFeedbackStudent`). Tests `subjectFeedback.test.ts`. The old interview "Feedback" list is the "My Feedback" tab of My Interviews (`components/hiring/InterviewFeedbackList.tsx`).
