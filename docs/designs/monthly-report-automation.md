# Monthly Report: fill it automatically

Status: proposal, 14/12/2026. Builds on the existing Monthly Report (`lib/monthlyReport`, `/hod/monthly-report`, `/principal/monthly-report`).

## Idea

The report **reads** approved records when it is opened. Nothing is copied into it by other modules.

- One function, `loadAutoPoints(college, department, month)`, with one small reader per source.
- An edited, rejected or deleted record changes the report by itself. No hooks in the approval routes.
- Each automatic point shows its source and links to the record. To correct it, correct the record.
- The HOD can **hide** an automatic point (reason required) and add manual points, as today.
- **Submit freezes** the points into `monthlyReports.entries`. A submitted report never changes. Allow Edit reopens it and reads the sources again.
- The same event from two sources (for example an event request and a faculty profile entry) is merged on title + start date; the HOD can hide what is left.

**Which month:** events go by their start date. Records approved later than they happened (publications, awards, achievements) go by the approval or entry date, so nothing falls into a month already submitted.

## The 14 sections

### Ready: the data and its entry screen exist (7)

| Section | Source | Counted when |
|---|---|---|
| Examinations | Published Mid timetables, Mid exam dates, published semester results | Published |
| Publications | R&D publications | APPROVED |
| Organized by Department | Internal event requests (with report and photos), R&D conferences / workshops / hackathons, faculty "conducted" training entries | Approved; profile entries as saved |
| Attended by Faculty | External event requests, faculty "participated" FDP / workshop entries | Same |
| Attended by Students | Student permissions (hackathons, paper presentations, sports, cultural, conferences, clubs) | Approved |
| Internships | Student permissions (internship categories), counselling record internships | Approved; record rows once the document is ticked |
| Faculty Achievements / Awards | Faculty profile Awards & Recognition | As saved (no approval today: the HOD's review is the check) |

Two limits:

- Semester-end exam timetables are not in the app (only Mid). Those lines stay manual until the Exam Cell can enter them.
- A permission shows that a student was **allowed** to attend, not that they attended or won.

### Partial: a small addition needed (3)

| Section | Have | Missing |
|---|---|---|
| Resource Person / Judge | R&D reviewer / editor records | A "Resource Person / Judge" type on the faculty training entry |
| Student Achievements | Counselling record achievements (students add their own) | Count only rows whose document the counsellor ticked |
| Placements | Counselling record placement rows (no date) | A Placement Department screen with Excel import: Regd. No, company, package, offer date |

### Need a new entry point (4)

Well-being Activities, Industrial / Field Visits, Special Guests, Other Events.

Build **one** "Activity Entry" screen for all of them, not four modules:

- Fields: section, title, date(s), venue, departments or whole college, years, participant count, resource person / guest, short description, photos.
- The Principal / VP picks, per section, **who may post** (a list of staff logins). The psychology team posts Well-being, the NSS coordinator posts NSS, the Physical Director posts Sports.
- No new login role is needed.
- The same screen covers any section the Principal adds later.

## Sections worth adding

| New section | Source | New work |
|---|---|---|
| Funded Projects & Consultancy | R&D sponsored, seed funding, consultancy (approved) | Reader only |
| Patents, Innovations & Ph.D. | R&D innovations, IPR, Ph.D. supervision (approved) | Reader only |
| Results Summary | Published results (pass %, toppers) | Reader only |
| New Faculty Joined | Faculty records by joining date | Reader only |
| NSS / NCC | Activity Entry | None beyond the screen |
| Sports & Games | Activity Entry + sports permissions | None beyond the screen |
| Club Activities | Activity Entry + club permissions | None beyond the screen |
| MoUs & Collaborations | Activity Entry | None beyond the screen |

## Who sees and does what

| Role | Access |
|---|---|
| Faculty, students | Enter their own records in the existing screens. No report access. |
| Section poster (chosen by the Principal) | Activity Entry for their sections only; edits their own entries |
| HOD | Own departments: preview, hide with reason, add points, submit |
| Principal / VP / College Admin | All departments: preview live even before submit, consolidated, PDF / DOCX, Allow Edit, sections, posters |
| College Office | View submitted reports |

A whole-college entry (no department) appears once in the consolidated report, under "College".
Every API checks its own role and department; menu visibility is not the protection.
Students' counselling rows give the report only name, class, organisation / achievement and date.

## Build order

1. **Auto points:** readers for Publications, event requests, permissions, Examinations, faculty FDP / awards. Preview with source labels, hide, freeze on submit. No new data entry.
2. **Activity Entry** screen and the poster lists. Covers the 4 missing sections plus NSS, Sports, Clubs, MoUs.
3. **R&D projects, results summary, new faculty** readers.
4. **Placements** screen and import; Resource Person type.

Cost: reads are per department and month, cached 10 minutes; submitted reports are read from their frozen copy.

Needs permission: menu entries go in `navConfig.ts` (protected file).

## To decide

1. Well-being: is Psychology a department in the college, or a few named people? (The poster list works for both.)
2. Placements: does the Placement Department or T&P enter them?
3. Awards and FDPs on faculty profiles have no approval. Is the HOD's review at report time enough?
