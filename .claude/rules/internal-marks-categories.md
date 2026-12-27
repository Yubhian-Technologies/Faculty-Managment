---
paths:
  - "src/app/api/college/exam-marks-categories/**"
  - "src/lib/exams/internalExamMarks*"
  - "src/lib/exams/marksBreakdown*"
  - "src/lib/exams/marksCategoriesServer*"
  - "src/lib/exams/midCombine*"
  - "src/app/api/college/exam-configurations/**"
  - "src/components/exams/ExamConfigurationPanel*"
  - "src/components/exams/ExamMarksCategoriesCard*"
---

# Internal marks: marks categories

- Exam Cell > Mid Configuration > Marks > "Marks categories" (`ExamMarksCategoriesCard`, `GET/POST /api/college/exam-marks-categories`, `PATCH/DELETE .../[id]`): a named internal / external max + components shared by a group of subjects (`examMarksCategories/{id}`: `examType`, `components`, `subjectIds`, `subjects` snapshot). Subjects are added many at a time (tick from a course's list, or paste codes resolved within one catalog course); a subject is in at most one category per exam type; skipped ones come back with the reason. Validation `lib/exams/marksBreakdown.ts`.
- **Every reader goes through `loadExamConfig`** (`lib/exams/internalExamMarks.ts`): the subject's category (`categoryForSubject`, `array-contains` on `subjectIds`) first, else `examConfigurations/{courseId}_year{y}_{type}` - used by `resolveExamConfigForBatch` (mentoring), `internal-exam-marks` GET (`include=config`) and POST, and `exam-configurations` GET `?subjectId`. Never read `examConfigurations` by id directly for a subject.
- **Locked once marks exist** (`marksEnteredFor`, `lib/exams/marksCategoriesServer.ts`): changing a category's breakdown, deleting it, or adding / removing a subject is refused (409 / skipped, naming who) when a batch of the subject has `enteredCount > 0` and its teaching assignment isn't `isPast`.
- **How the Mids count** (`midCombine` on a configuration and on a category, chosen with the breakdown; `lib/exams/midCombine.ts`, pure): **Add Up** (`ADD`, also when missing - every active component added up, as before) or **Best x 0.8 + Least x 0.2** (`BEST_80_20`): the two components marked Mid I / Mid II (`ExamConfigComponent.combineAs` 1 / 2, set in the breakdown editor, separate from the question-paper link `midNumber`) count once as 0.8 x the better + 0.2 x the other (missing = 0, 2 decimals), the rest added on. The two need the same maximum, which counts once in the Internal Maximum Marks (M1 30 + M2 30 + Assignment 5 = 35; `breakdownTotal`, `midCombineError` in `checkMarksBreakdown` and the `exam-configurations` POST). `loadExamConfig` carries a category's rule. Every total uses `internalTotal`: the faculty's Internal Marks entry, HOD Internal Exam, Principal Internal Marks (list + edit dialog), the counselling sheet (`mentoring/progress.ts`) and the register's Assessment sheet. A saved configuration stays view-only (its rule with it). Tests `lib/exams/midCombine.test.ts`.
