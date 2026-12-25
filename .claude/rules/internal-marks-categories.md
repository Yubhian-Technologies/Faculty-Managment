---
paths:
  - "src/app/api/college/exam-marks-categories/**"
  - "src/lib/exams/internalExamMarks*"
  - "src/lib/exams/marksBreakdown*"
  - "src/lib/exams/marksCategoriesServer*"
---

# Internal marks: marks categories

- Exam Cell > Mid Configuration > Marks > "Marks categories" (`ExamMarksCategoriesCard`, `GET/POST /api/college/exam-marks-categories`, `PATCH/DELETE .../[id]`): a named internal / external max + components shared by a group of subjects (`examMarksCategories/{id}`: `examType`, `components`, `subjectIds`, `subjects` snapshot). Subjects are added many at a time (tick from a course's list, or paste codes resolved within one catalog course); a subject is in at most one category per exam type; skipped ones come back with the reason. Validation `lib/exams/marksBreakdown.ts`.
- **Every reader goes through `loadExamConfig`** (`lib/exams/internalExamMarks.ts`): the subject's category (`categoryForSubject`, `array-contains` on `subjectIds`) first, else `examConfigurations/{courseId}_year{y}_{type}` - used by `resolveExamConfigForBatch` (mentoring), `internal-exam-marks` GET (`include=config`) and POST, and `exam-configurations` GET `?subjectId`. Never read `examConfigurations` by id directly for a subject.
- **Locked once marks exist** (`marksEnteredFor`, `lib/exams/marksCategoriesServer.ts`): changing a category's breakdown, deleting it, or adding / removing a subject is refused (409 / skipped, naming who) when a batch of the subject has `enteredCount > 0` and its teaching assignment isn't `isPast`.
