---
paths:
  - "src/app/*/exam-cell/mid-question-paper/**"
  - "src/app/api/college/mid-question-papers/**"
  - "src/lib/midPaper/rules*"
  - "src/lib/pdf/midQuestionPaperTemplate*"
---

# Mid Question Paper (Exam Cell generates, nothing stored)

- **Template** (Mid Configuration > Question paper, `midPaperTemplates/{courseKey}__{regulation|ALL}`, `MidPaperTemplateCard`): a paper is 6 questions in three OR-pairs (1/2, 3/4, 5/6); `sequences` = the levels of Q1-6 for each level Q1 may start at (L2/L3/L4, entered in full); `units` = for a Mid of N units, the unit (by position in the Mid) of each question - every unit the same number (`cleanTemplate`); instruction line; optional max marks (default 3 x the bank's marks); `regdBoxes` = Regd. No boxes printed (default 12, 6-20; VWU numbers are 11 characters).
- **Generate** (`/exam-cell/mid-question-paper`, `POST /api/college/mid-question-papers`, EXAM_CELL / SUPER_ADMIN, writes NOTHING): pick a Mid timetable + exam date + Q1 level -> every subject on that date per branch is matched to its question bank (bank `deadlineId` == timetable `planId`, same subject + branch); only a COMPLETE bank gives a paper; `pickPaper` (`lib/midPaper/rules.ts`) picks 6 different complete questions of the slot's unit and level - a question's level is the one ALL its parts share - and lists shortages instead when a bank lacks them. Swap / Regenerate happen in the browser from the returned candidates.
- **PDF** (`lib/pdf/midQuestionPaperTemplate.ts`, portrait, MathJax formulas): code box (regulation number) + Regd. No boxes, letterhead, "I YEAR B.TECH I SEMESTER MID-1 EXAMINATION", academic year, subject, Branch & Sections (department code + the bank's sections), date and time (timetable session), max marks, instruction, the Course Outcomes used, UNIT rows + OR pairs with Marks / CO / BL / PO. File name `MID1_<academic year>_<reg>_<COURSE>_<I-I>_<branch>_<code>_<subject>_Sec-A-B-C.pdf`.
