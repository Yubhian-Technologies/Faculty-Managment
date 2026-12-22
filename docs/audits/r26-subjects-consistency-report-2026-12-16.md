# R26 Subjects and Assignments: End-to-End Consistency Report

**Date:** 16/12/2026
**Colleges:** VIT (Vishnu Institute of Technology), VWU (Vishnu Women's University)
**Regulation:** R26
**Source:** live database, read only. Nothing was changed.

---

## 1. Summary

| | VIT | VWU |
|---|---:|---:|
| R26 master subjects | 78 | 67 |
| R26 branch assignments | 412 | 312 |
| Distinct subject codes assigned | 78 | 66 |
| Branches with R26 assignments | 9 | 10 |
| Years loaded | Year 1 only | Year 1 only |
| Same subject under two codes, same branch | Several families (Section 3.2) | 6 subjects, 4 branches, 12 branch-subject pairs (Section 3.1) |
| Same code on one branch in both semesters | 51 pairs | 0 |
| Master hours do not match lecture + tutorial + practical | 0 | 19 subjects |
| Branch copies that differ from the master | 0 | 90 |
| Stale department names on assignments | 0 | 42 |
| Master subject assigned nowhere | 0 | 1 (BS101 English) |

**Main points**

1. **Both colleges have R26 for Year 1 only.** There are no R26 subjects for Years 2 to 4. VWU's MBA and M.Tech have no R26 subjects. Confirm this is intended, because it is a coverage gap if R26 is meant to run the whole course.
2. **VIT has the largest structural problem.** The same code is assigned to the same branch in both semesters 51 times. Branch-specific courses are spread across branches that should not carry them. The Computational Thinking, IT and Electronics Workshop, and English lab families each appear under several codes for the same branch.
3. **VWU has a cleaner structure.** Six same-branch duplicates (the Semester 2 code of each is not in use yet), 19 subjects whose weekly hours need confirming, and stale department names on 42 assignments.
4. **Naming is inconsistent in both colleges.** Codes look cut off or system-generated, short codes are shared by different subjects, and spelling varies ("Counseling" and "Counselling").

**What is not known:** there is no official R26 curriculum in the repository. Findings marked **Internal** are inconsistencies inside the data and are wrong whatever the curriculum says. Findings marked **Confirm** depend on the approved R26 curriculum, which the Dean Academics must confirm before anything is changed.

---

## 2. Scope and Method

- **Read:** every R26 master subject, every R26 branch assignment, the courses and the departments, for both colleges.
- **Checks run:**
  - duplicates by name, by code, and by branch and semester, including the same code in both semesters of one branch;
  - master against branch copies (code, name, type, credits, hours, lecture-tutorial-practical);
  - hours against lecture + tutorial + practical, and credits against the convention (lecture and tutorial = 1 credit per hour, practical = 0.5 credit per hour);
  - short codes shared by different subjects;
  - assignments with a missing subject, branch, or course;
  - semester against year, and year against course length;
  - master subjects with no assignment;
  - stored department names against the department record.
- **Not checked:** the approved R26 curriculum (not in the repository); attendance and marks history for subjects that would be retired.

---

## 3. Duplicates: Same Subject, Same Branch, Different Code

### 3.1 VWU (Internal: fix once the Dean confirms the correct code)

| # | Subject | Codes and semester | Branches affected | Issue |
|---|---|---|---|---|
| 1 | Engineering Chemistry | UG26BS1T09 (S1), UG26BS2T16 (S2) | CSE; CSE [Cyber Security] | Both semesters. Each branch takes the subject twice in Year 1. |
| 2 | Engineering Chemistry Lab | UG26BS1P11 (S1), UG26BS2P18 (S2) | CSE; CSE [Cyber Security] | Both semesters. |
| 3 | English for Skill Enhancement | UG26BS1T13 (S1, 4 h/week in master), UG26BS2T20 (S2, 3 h/week) | Information Technology; Mechanical | Both semesters. Hours also differ. |
| 4 | English Language and Communication Skills Lab | UG26BS1P14 (S1), UG26BS2P21 (S2) | Information Technology; Mechanical | Both semesters. |
| 5 | Idea Lab | UG26EC1P04 (S1, 2 h in master), UG26EC2P02 (S2, 1 h) | CSE; CSE [Cyber Security] | Both semesters. Hours differ in master. |
| 6 | Health and Wellness, Yoga and Sports | UG26BS1P15 (S1, 2 h in master), UG26BS2P22 (S2, 1 h) | CSE; CSE [Cyber Security] | Both semesters. Hours differ in master. |

**Not duplicates, but name collisions to check:**

| Subject name | Codes | Why it matters |
|---|---|---|
| Engineering Drawing | UG26ME1T02 (S1: Civil, EEE, VLSI, ECE); UG26ME2T01 (S2: IT, Mechanical) | Different branches, so probably a deliberate split. Same short code `ED`. |
| Engineering Mechanics | UG26ME1T01 (S1: IT, Mechanical, 2-1-0); UG26CE2T01 (S2: Civil, EEE, VLSI, ECE, 3-0-0) | Different branches but **different structure** (lecture and tutorial split, hours). One definition should be chosen. |
| Principles of Modern Physics Lab | UG26BS1P08 (S1: CSE, Cyber); UG26BS2P14 (S2: IT, Mechanical) | Different branches. Same short code `PMP-LAB`. |

### 3.2 VIT (Internal for the English lab; Confirm for the rest)

| # | Subject | Codes and semester | Branches affected | Issue |
|---|---|---|---|---|
| 1 | English for Technical Communication and MOODLE Lab | ET-COMMUNICATION-MOODLE-LAB (S1); ET-COMMUNICATIONS-MOODLE-LAB (S2, typo "COMMUNICATIONS"); ET-COMMUNICATIONS-MOODLES-LAB-2 (S1 and S2, name "...MOODLES laboratory") | Civil, CSE, EEE, Mechanical (first two codes, both semesters). AI&ML and AI&DS (third code, both semesters). | **Three codes for one lab.** Four branches get the lab twice in Year 1. |
| 2 | Computational Thinking and Problem Solving (C and Python) | S1: CTPS-C, CTPS-C-2 ("with C"), CTPS-C-LAB-2, CTPS-C-LAB-3, CTPS-PYTHON, CTPS-PYTHON-LAB. S2: CTPS-PYTHON-2, CTPS-PYTHON-LAB-2 | Civil, EEE, Mechanical (S1 and S2) | **Two C theory courses in S1** (CTPS-C and CTPS-C-2), two C labs in S1 (CTPS-C-LAB-2 and -3), and **two Python theory courses across the year** (CTPS-PYTHON in S1, CTPS-PYTHON-2 in S2). |
| 3 | IT and Electronics Workshop | IT-ELECTRONICS-WORKSHOP (S1, all 9 branches); ITELECTRON (S2: Civil, EEE, Mechanical); IT-ELECTRONIC-WORKSHOP-LAB (S2: ECE, IT); ITWORKSHOP (S1: Civil, CSBS, CSE, EEE, Mechanical) | Civil, EEE, Mechanical carry **four** workshop-type subjects in Year 1. IT and ECE carry the IT and Electronics workshop in both semesters. | Same concept under several codes and two names ("IT and Electronics Workshop" and "IT & Electronic Workshop"). |
| 4 | Workshop Practice | WORKSHOPPR, both S1 and S2 | Civil, EEE, Mechanical | Same code in both semesters for the same branch. See Section 5. |
| 5 | Applied Chemistry | AC (S1: IT, ECE); AC-EMERGING-TECHNOLOGIES (S1: IT, ECE; S2: others); AC-LAB and AC-EMERGING-TECHNOLOGIES-LAB | IT and ECE have two applied chemistry theories and two labs in S1 | Confirm whether both are meant for the same branch. |
| 6 | Physics for Mechanical | PHYSICS-MECHANICAL-ENGINEERING with PME-LAB (Mechanical, S1); PHYS-MECHANICAL-SYSTEMS-LAB (Civil, EEE, Mechanical, S1) | Mechanical has **two** physics-for-mechanical labs | Duplicate lab for Mechanical. |

**Usage as of 16/12/2026** (what is safe to remove once the code to keep is confirmed):

| College | Code | Teaching assignments | Timetable periods | Attendance records |
|---|---|---:|---:|---:|
| VWU | UG26BS2T16, UG26BS2P18, UG26BS2T20, UG26BS2P21, UG26EC2P02, UG26BS2P22 (the Semester 2 code of all six duplicates) | 0 | 0 | 0 |
| VIT | CTPS-C-2, CTPS-C-LAB-2, CTPS-PYTHON-2, CTPS-PYTHON-LAB-2 | 0 | 0 | 0 |
| VIT | ITELECTRON, IT-ELECTRONIC-WORKSHOP-LAB | 0 | 0 | 0 |
| VIT | CHEM-MECHANICAL-ENGINEERS (+LAB), PHYS-CIVIL-ENGINEERS (+LAB) | 0 | 0 | 0 |
| VIT | ET-COMMUNICATIONS-MOODLE-LAB | 4 | 0 | 0 |
| VIT | ET-COMMUNICATIONS-MOODLES-LAB-2 | 6 | 18 | 52 |
| VIT | ET-COMMUNICATION-MOODLE-LAB | 12 | 36 | 91 |

The VIT English lab has attendance on two codes, so it needs a merge and cannot be a simple removal. A code with no usage may only be unused because Semester 2 has not started.

---

## 4. Branch-Specific Courses Given to the Wrong Branch (Confirm)

VIT assigns the branch-specific basic science courses for Civil, EEE and Mechanical to all three branches.

| College | Branch | Assigned | Written for | Confirm |
|---|---|---|---|---|
| VIT | Civil | Chemistry for Electrical Systems (+lab) and Chemistry for Mechanical Engineers (+lab), plus its own Chemistry for Civil Engineers (+lab) | Electrical; Mechanical | Should Civil take only its own chemistry? |
| VIT | EEE | Chemistry for Civil Engineers (+lab) and Chemistry for Mechanical Engineers (+lab), plus its own Chemistry for Electrical Systems (+lab) | Civil; Mechanical | As above. |
| VIT | Mechanical | Chemistry for Civil Engineers (+lab) and Chemistry for Electrical Systems (+lab), plus its own Chemistry for Mechanical Engineers (+lab) | Civil; Electrical | As above. |
| VIT | Civil | Physics for Electrical Systems (+lab) and Physics for Mechanical Systems Lab, plus its own Physics for Civil Engineers (+lab) | Electrical; Mechanical | Should Civil take only its own physics? |
| VIT | EEE | Physics for Mechanical Systems Lab and Physics for Civil Engineers (+lab), plus its own Physics for Electrical Systems (+lab) | Mechanical; Civil | As above. |
| VIT | Mechanical | Physics for Electrical Systems (+lab) and Physics for Civil Engineers (+lab), plus its own Physics for Mechanical (+lab) and Physics for Mechanical Systems Lab | Electrical; Civil | As above. |

Pattern: each of Civil, EEE and Mechanical carries courses written for the other two branches. Physics for Advanced Computing is given to all nine VIT branches, so it may be a common course. Confirm the intent with the curriculum.

**VWU (Confirm):**

| Subject | Code | Branches assigned | Question |
|---|---|---|---|
| Elements of Building Construction Materials and MEP | UG26CE1T01 | Civil; EEE, VLSI, ECE (S1) | A civil subject given to electrical and electronics branches. |
| Foundations of Electrical & Electronics Engineering | UG26EE2T01 | Civil, EEE, VLSI, ECE (S2) | Electrical subject given to civil and electronics branches. |
| Engineering Mechanics | UG26CE2T01 | Civil, EEE, VLSI, ECE (S2) | Civil-coded subject for electrical and electronics branches. See Section 3.1. |

---

## 5. Same Code on One Branch in Both Semesters (VIT, Confirm)

VIT assigns 51 branch-and-code pairs to the same branch in both Semester 1 and Semester 2. A student takes both semesters in Year 1, so each pair is either a double entry or a subject that should run in one semester only. VWU has no such pairs.

| Code | Subject | Branches | Likely status |
|---|---|---:|---|
| DESIGNTHIN | Design Thinking and Innovation | 7 | Likely wrong. Confirm the semester. |
| AITOOLSAND | AI Tools and Applications | 7 | Likely wrong. Confirm the semester. |
| NSSSPORTS | NSS, Sports and Yoga | 7 | Possibly intended, since NSS and Sports can run each semester. Confirm. |
| ET-COMMUNICATION | English for Technical Communication | 5 | Likely wrong. |
| BE-ELECTRONICS-ENGINEERING | Basic Electrical and Electronics Engineering | 5 | Likely wrong. |
| UNIVERSALH | Universal Human Values-II | 4 | Likely wrong. Zero credit. |
| ENGI-GRAPHICS | Engineering Graphics | 3 | Likely wrong. |
| WORKSHOPPR | Workshop Practice | 3 | Likely wrong. |
| PHYS-ADVANCED-COMPUTING (+LAB) | Physics for Advanced Computing | 2 each | AI&ML and AI&DS. Confirm. |
| AC-EMERGING-TECHNOLOGIES (+LAB) | Applied Chemistry for Emerging Technologies | 2 each | AI&ML and AI&DS. Confirm. |
| ET-COMMUNICATIONS-MOODLES-LAB-2 | English for Technical Communications and MOODLES laboratory | 2 | AI&ML and AI&DS. Confirm. |

Fixing one of these means deciding which semester is right and retiring the other assignment for that branch.

---

## 6. Hours and Credits

### 6.1 Weekly hours (VWU, Confirm)

For **19 subjects** the master's weekly hours are higher than lecture + tutorial + practical. Example: UG26BS1T01 (Linear Algebra for Artificial Intelligence) is 3-0-0 in the curriculum columns, the master says 5 hours, and **the live timetables schedule it 5 periods a week**.

This is therefore not a typing mistake that can be corrected from the data. Either the lecture, tutorial or practical figures are incomplete, or the timetables carry more periods than the curriculum allows. The Dean should confirm the weekly hours. Do not lower them until then: classes are running on these timetables.

| Master says | Subjects | Lecture-tutorial-practical |
|---|---|---|
| 5 hours | UG26BS1T01, UG26BS1T02, UG26BS1T03, UG26BS1T04, UG26BS1T05, UG26BS1T09, UG26BS1T10, UG26CS1T02, UG26EC1T02, UG26EE1T02 (10) | 3-0-0 |
| 4 hours | UG26BS1T13, UG26CE1T01, UG26CS1T01, UG26EC1T01, UG26EE1T01, UG26EE1T03 (6) | 3-0-0 |
| 5 hours | UG26ME1T01 (Engineering Mechanics) | 2-1-0 |
| 2 hours | UG26BS1P15 (Health and Wellness), UG26EC1P04 (Idea Lab) (2) | 0-0-1 |

### 6.2 Credits (passed, with one exception)

For every teaching subject in both colleges, credits = lecture + tutorial + practical / 2, except the three zero-credit subjects in Section 6.3.

### 6.3 Zero-credit subjects (Confirm)

| College | Subject | Code | Type |
|---|---|---|---|
| VIT | NSS, Sports and Yoga | NSSSPORTS | Mandatory, non-credit |
| VIT | Environmental Science | ENVIRONMEN | Mandatory, non-credit |
| VIT | Universal Human Values-II | UNIVERSALH | Mandatory, non-credit |
| VWU | Counseling, Library | COUN, LIB | Non-teaching (intended) |

---

## 7. Naming and Codes

### 7.1 VIT

| Issue | Examples | Type |
|---|---|---|
| Code looks system-generated | `A2615701` for "Business communication and value science lab-1" | Internal |
| Codes that read as cut off | DIFFERENTI, DIGITALLOG, LINEARALGE, SEMICONDUC, ENVIRONMEN, UNIVERSALH, WORKSHOPPR, ITWORKSHOP, ITELECTRON, AITOOLSAND, DESIGNTHIN | Internal |
| Codes follow no single format | Some hyphenated, some not (VIT R23 used the form 23XX####) | Confirm |
| Short code shared by different subjects | CTP (4 subjects), CTP LAB (5), PHY LAB (3), ENG LAB (3), CHE (2), CHE LAB (2), AC (2), AC LAB (2), IT&EWS (2), PHY (2) | Internal |
| Missing short code | PHYSICS-MECHANICAL-ENGINEERING | Internal |
| Short code is the code itself | PME-LAB | Internal |
| Name variants for the same subject | "using C" / "with C"; "Laboratory" / "Lab"; "Communication" / "Communications"; "MOODLE" / "MOODLES"; "IT & Electronic Workshop" / "IT and Electronics Workshop" | Internal |
| Punctuation | "Data Structures and Algorithms using 'C' And 'Python'" (curly quotes, capital "And") | Internal |
| Spelling | COUNSELLING (the app uses "Counselling") | Internal |

### 7.2 VWU

| Issue | Examples | Type |
|---|---|---|
| Short code shared by different subjects | ED (2 Engineering Drawing); EM (2 Engineering Mechanics); EC (2 Engineering Chemistry); EC-LAB (2); ESE (2 English for Skill Enhancement); ELCS-LAB (2); IDEA-LAB (2); H&W,Y&S (2); PMP (Modern Physics and Principles of Modern Physics); PMP-LAB (2) | Internal |
| Malformed short code | `F -EEE` (UG26EE2T01); comma in `H&W,Y&S` | Internal |
| Spelling | "Counseling" (COUN) | Internal |
| Punctuation | "Electrical Circuit Analysis – I" (en dash) | Internal |

---

## 8. Department Names and Unused Subjects

| College | Issue | Detail | Type |
|---|---|---|---|
| VWU | Stale department name on 42 assignments | Assignments store "CSE [ARTIFICIAL INTELLIGENCE & MACHINE LEARNING]" and "CSE [ARTIFICIAL INTELLIGENCE & DATA SCIENCE]". The department record reads "CSE[...]" (no space). 21 assignments each. | Internal |
| VWU | Subject assigned nowhere | BS101 English (the only R26 subject with an academic year set, 2026-27) | Internal |

---

## 9. Coverage

| College | Finding | Type |
|---|---|---|
| VIT | R26 is loaded for Year 1 (Semesters 1 and 2) only. Years 2 to 4 have no R26 subjects. | Confirm |
| VWU | R26 is loaded for Year 1 only. Years 2 to 4 have no R26 subjects. | Confirm |
| VWU | MBA and M.Tech have no R26 subjects. All 67 R26 subjects are B.Tech. | Confirm |
| VIT and VWU | Every branch has both Semester 1 and Semester 2 in Year 1. | Passed |

---

## 10. Checks That Passed

- No assignment points to a missing subject, branch, or course.
- No branch has the same code twice in the same semester.
- Every VIT R26 subject is assigned to at least one branch.
- Semester number matches year (Year 1 = Semesters 1 and 2) in both colleges.
- No R26 subject is inactive.
- Credits follow the convention for every teaching subject (Section 6.2).
- VIT branch copies match the master on code, name, type, credits and hours (no differences).
- No VIT department name is stale.

---

## 11. Fix Plan (in order)

| Step | Action | Scope | How | Owner | Decision |
|---|---|---|---|---|---|
| 1 | Confirm the Year 1 R26 curriculum branch by branch: Section 4, Section 5 (51 pairs), CE1T01 and Engineering Mechanics, and the Computational Thinking and workshop families | Both | Compare with the approved R26 Year 1 curriculum | Dean Academics | _to fill in_ |
| 2 | Decide the one correct code for each duplicate family in Sections 3.1 and 3.2 | Both | Choose the code to keep; the others are retired | Dean Academics | _to fill in_ |
| 3 | Remove the wrong branch assignments and same-branch duplicates | Both | Use the Academics Curriculum screens. Before removing, check attendance and marks: the app refuses a timetable reset for an assignment that has either. | Academics office | _to fill in_ |
| 4 | Confirm the weekly hours of the 19 VWU subjects in Section 6.1, then make the master, the branch copies and the timetables agree | VWU | Dean confirms the hours; Academics office edits the master subject | Dean Academics | _to fill in_ |
| 5 | Rename codes and names: truncated and system-generated VIT codes, the English lab family, the Computational Thinking family, the workshop family, the "Counseling" / "Counselling" spelling | Both | Use the Rename flow for subjects in use, which keeps the old code for result imports | Academics office | _to fill in_ |
| 6 | Fix shared and malformed short codes (Section 7) | Both | Edit short codes | Academics office | _to fill in_ |
| 7 | Resync the VWU stale department names on the 42 assignments, or correct the department record | VWU | Rename cascade | Developer | _to fill in_ |
| 8 | Decide the VWU BS101 English: assign it or delete it | VWU | Assign or remove | Dean Academics | _to fill in_ |
| 9 | Decide when R26 Years 2 to 4 and the VWU MBA and M.Tech subjects are loaded | Both | Load the curriculum | Dean Academics | _to fill in_ |

---

## 12. Supporting Files

Raw data and the check scripts stay in the session scratchpad (`C:\Users\gurun\AppData\Local\Temp\claude\s\545116558742\scratchpad`):

- `VIT-R26-assigned-subjects.csv` and `VWU-R26-assigned-subjects.csv`: every R26 assignment, one row each.
- `r26-dump.json`: the full R26 data read from the database for both colleges.
- `r26-findings.json`: the findings from the first check pass.
- `analyze-r26.js` and `analyze-r26-2.js`: the check scripts. They read `r26-dump.json` and write no database changes.

College ids: VIT `fffeab8b168a4b449dea`; VWU `c3a1195c049c44ca9945`.
