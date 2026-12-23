# R23 Subject Mismatch Report: VIT and VWU

Date: 17/12/2026. B.Tech, Regulation R23.

Compiled from the audits in this folder. The database was not queried again, so every count is as of 15-16/12/2026.

| Source | Date | Covers |
|---|---|---|
| [r23-subjects-db-audit-2026-12-15.md](r23-subjects-db-audit-2026-12-15.md) | 15/12/2026 | Both colleges, first pass and action plan |
| [vit-r23-cross-check-2026-12-16.md](vit-r23-cross-check-2026-12-16.md) | 16/12/2026 | VIT, row-by-row against the official list, with document IDs |
| [vit-r23-issues-for-dean-2026-12-16.md](vit-r23-issues-for-dean-2026-12-16.md) | 16/12/2026 | VIT, final issue list (after the internship fixes) |
| [vwu-r23-issues-for-dean-2026-12-16.md](vwu-r23-issues-for-dean-2026-12-16.md) | 16/12/2026 | VWU, internal-consistency issue list |

Where the 15/12 and 16/12 audits differ, this report uses the 16/12 figure. See section 5.

---

## 1. Summary

The two colleges have different problems.

- **VIT has a code problem.** An official R23 list exists. 531 of 623 department-semester entries (85%) are correct. Most of the rest are the right subject under the wrong code, largely because a past clean-up merged official codes together and because IV-I subjects were entered under short codes (DL, QC, RPA ...).
- **VWU has an unverified curriculum.** There is no official VWU R23 course structure to compare against. The audit can only find what is inconsistent inside the system: chiefly 61 subject names that exist under more than one code. **Whether VWU is actually right or wrong is unknown until the University sends its course structure.**

| | VIT | VWU |
|---|---:|---:|
| R23 subject records | 387 | 465 |
| Semester assignments | 792 (15/12 snapshot) | 877 |
| Official list available | Yes (352 codes, 623 entries) | **No** |
| Correct against official list | 531 / 623 (85%) | Cannot be measured |
| Official codes that do not exist | 29 | Cannot be measured |
| Assignments under the wrong code | 80 | Cannot be measured |
| Official subjects not assigned | 12 | Cannot be measured |
| Same code on more than one record | 5 codes (11 records) | 0 |
| Same name under more than one code | Present via short codes and merges | 61 names |
| Name differs from official on same code | 2 | Cannot be measured |
| Credit mismatch on same code | 0 | Cannot be measured |
| Marks blank / not adding up | Not checked | 5 subjects |
| Orphan subject references | 0 | 0 |

---

## 2. VIT

### 2.1 Position by department

| Department | Official entries | Correct | Wrong code | Not assigned | Extra in system | Correct % |
|---|---:|---:|---:|---:|---:|---:|
| CIVIL | 69 | 60 | 8 | 1 | 20 | 87% |
| ECE | 68 | 59 | 9 | 0 | 21 | 87% |
| AI&ML | 68 | 59 | 9 | 0 | 21 | 87% |
| ME | 70 | 60 | 9 | 1 | 20 | 86% |
| CS&BS | 69 | 59 | 9 | 1 | 19 | 86% |
| AI&DS | 68 | 58 | 7 | 3 | 28 | 85% |
| EEE | 68 | 57 | 8 | 3 | 27 | 84% |
| CSE | 71 | 59 | **12** | 0 | 24 | **83%** |
| IT | 72 | 60 | 9 | 3 | 19 | **83%** |
| **Total** | **623** | **531** | **80** | **12** | **199** | **85%** |

"Extra in system" is mostly harmless: 185 of the 199 are activity periods (Library, Counselling, Sports, CRT ...).

### 2.2 Root causes

Most VIT mismatches come from three causes.

1. **Official codes were merged during a duplicate clean-up.** 28 subjects now stand in for official codes that were folded into them. Departments end up sharing one code, so one department sees another's code and an edit for one changes all.
2. **Subjects were entered under short codes.** Especially IV-I: `DL`, `PE`, `HRPM`, `COI`, `SWM` and others, where the official code is `23xx7T..`.
3. **First-year activity codes were collapsed across semesters.** `23BS1P05` and `23BS1P06` (I-I codes) are used in I-II, where the official codes are `23BS2P05` and `23BS2P06`.

### 2.3 Official codes that do not exist (29)

| Department | Missing codes |
|---|---|
| CIVIL | 23CE7P01 Revit Architecture, 23CE7T08 Railways and Airport Engineering, 23HS7T01 Advance Construction Management |
| EEE | 23EE7P01 Power Systems Simulation Lab, 23EE7T01 Power System Operation and Control, 23EE7T04 Electrical Distribution System, 23EE7T05 Electric Vehicles, 23HS7T02 Energy Management & Auditing |
| ME | 23ME7P02 Mechatronics Lab, 23ME7T02 Mechatronics, 23ME7T07 Smart Manufacturing, 23HS7T03 Operations Research |
| ECE | 23EC7P01 DSIP Lab, 23EC7T01 Cellular & Mobile Communications, 23EC7T02 Low Power VLSI Design, 23EC7T08 Digital Image Processing, 23HS7T04 Management Science, 23OE7T20 Principles of Operating Systems |
| CSE | 23CS7T06 Agile Methodologies, 23CS7T09 Quantum Computing |
| IT | 23IT7T09 MOOC Swayam / NPTEL course |
| AI&DS | 23AD7T07 Robotic Process Automation |
| AI&ML | 23AM7T01 Reinforcement Learning, 23AM7T03 Quantum Computing |
| CS&BS | 23HS7T06 Operations Management |
| Shared | 23BS2P05 Health and Wellness, Yoga and Sports (CIVIL, CSE, IT, CS&BS) |
| Shared | 23BS2P06 NSS/NCC/Scouts & Guides (EEE, ME, ECE, AI&DS, AI&ML) |
| Shared | 23OE7T02 Environmental Impact Assessment (CSE, AI&DS, AI&ML) |
| Shared | 23OE7T24 Swayam / NPTEL Course (EEE, ME) |

### 2.4 Assignments under the wrong code (80)

Grouped by what is wrong. The full row-by-row list is Issue 2 in the VIT Dean report.

| Stored as | Used by | Should be |
|---|---|---|
| `23BS1P06` (NSS/NCC) in I-II | AI&DS, AI&ML, ECE, EEE, ME | `23BS2P06` |
| `23BS1P05` (Health and Wellness) in I-II | CIVIL, CS&BS, CSE, IT | `23BS2P05` |
| `23BS2T01` (Communicative English) in I-I | CSE | `23BS1T01` |
| `COI` / `CI` (Constitution of India) | All 9 departments | `23HS7A01` |
| `SWM` (Solid Waste Management) | AI&ML, CS&BS, CSE, IT, ME | `23OE7T05` |
| `HRPM` | AI&DS, AI&ML, CSE, IT | `23HS7T05` |
| `PE` (Prompt Engineering) | AI&DS / AI&ML / CS&BS / CSE / IT | `23AD7P01` / `23AM7P01` / `23CB7P01` / `23CS7P01` / `23IT7P01` |
| `DL` (Deep Learning) | AI&DS / CS&BS / CSE | `23AD7T01` / `23IT7T02` / `23CS7T01` |
| `IOT` | CSE / IT | `23CS7T04` / `23IT7T01` |
| `SADP` | CS&BS / CSE, IT | `23CB7T01` / `23CS7T02` |
| `QC` (Quantum Computing) | AI&ML / CSE | `23AM7T03` / `23CS7T09` |
| `BDA` (Big Data Analytics) | AI&ML / IT | `23AM7T07` / `23IT7T06` |
| `PDD` (Product Design) | CIVIL, CS&BS, IT | `23OE7T12` |
| `EIA` | AI&ML, CSE | `23OE7T02` |
| `PSE` / `SE` / `POSE` (Software Engineering) | CIVIL / ECE / EEE | `23OE7T21` |
| `GTE-II`, `ACM`, `RAE`, `SEC` | CIVIL | `23CE7T01`, `23HS7T01`, `23CE7T08`, `23CE7P01` |
| `PSOC`, `EACM`, `EDS`, `EV`, `PSS-LAB` | EEE | `23EE7T01`, `23HS7T02`, `23EE7T04`, `23EE7T05`, `23EE7P01` |
| `CAD/CAM`, `CAD/CAM-LAB`, `OR`, `MECTR`, `MECH-LAB`, `SM` | ME | `23ME7T01`, `23ME7P01`, `23HS7T03`, `23ME7T02`, `23ME7P02`, `23ME7T07` |
| `CMC`, `MS`, `VLSI`, `DIP`, `OS`, `DS-DIP-LAB` | ECE | `23EC7T01`, `23HS7T04`, `23EC7T02`, `23EC7T08`, `23OE7T20`, `23EC7P01` |
| `DEVOPS`, `RPA` | AI&DS | `23AD7T03`, `23AD7T07` |
| `RL` | AI&ML | `23AM7T01` |
| `DV`, `OM` | CS&BS | `23CB7T05`, `23HS7T06` |
| `AM` | CSE | `23CS7T06` |

These pairs were matched by name or abbreviation. Each needs confirming before it is applied.

### 2.5 Official subjects not assigned (12)

| Department | Semester | Code | Subject | Subject record exists? |
|---|---|---|---|---|
| AI&DS | III-II | 23OE6T05 | Fundamentals of Electric Vehicles | Yes |
| AI&DS | IV-I | 23OE7T02 | Environmental Impact Assessment | No |
| AI&DS | IV-I | 23OE7T05 | Solid Waste Management | Yes |
| CIVIL | IV-I | 23CE7T05 | Swayam / NPTEL Course | Yes |
| CS&BS | III-I | 23OE5T01 | Green Buildings | Yes |
| EEE | III-I | 23OE5T10 | Object Oriented Programming through Java | Yes |
| EEE | III-II | 23OE6T04 | Principles of Database Management Systems | Yes |
| EEE | IV-I | 23OE7T24 | Swayam / NPTEL Course | No |
| IT | III-I | 23OE5T01 | Green Buildings | Yes |
| IT | IV-I | 23IT7T05 | MOOC Swayam / NPTEL course | Yes |
| IT | IV-I | 23IT7T09 | MOOC Swayam / NPTEL course | No |
| ME | IV-I | 23OE7T24 | Swayam / NPTEL Course | No |

Until these are assigned, faculty allotment, timetable, attendance and marks cannot start for them.

### 2.6 One code on several records (5 codes, 11 records)

| Code | Records | Departments |
|---|---:|---|
| `DL` | 3 | AI&DS, CSE, CS&BS (one each) |
| `PE` | 2 | IT, AI&ML, CS&BS, AI&DS on one; CSE on the other |
| `IOT` | 2 | CSE, IT |
| `HRPM` | 2 | IT + CSE on one; AI&ML + AI&DS on the other |
| `SADP` | 2 | CS&BS on one; IT + CSE on the other |

### 2.7 Name differs from the official name (2)

| Code | System | Official | Severity |
|---|---|---|---|
| `23IT5T04` (IT III-I) | Data Warehousing and Data Mining | 12 week MOOC Swayam / NPTEL course | **Critical.** Looks like a different subject. It has live references (about 51 per the 15/12 audit), so attendance and marks may be under the wrong subject. |
| `23EC5P03` (ECE III-I) | Applications of LabVIEW for Instrumentation & Communications | Applications of Lab view for Instrumentation & Communications | Wording only. The system's spelling is arguably the better one. |

### 2.8 Official code in an unexpected place (11)

May be a valid college choice; only Academics can say.

| Department | Semester | Codes | Official list has them for |
|---|---|---|---|
| AI&DS | I-I | 23BS1P06, 23CE1T01, 23BS1P01, 23ME1P01, 23BS1T01 | CIVIL, CSE, IT, CS&BS (I-I) |
| AI&DS | I-I | 23BS1T03 Chemistry, 23BS1P03 Chemistry Lab | CSE, IT, CS&BS (I-I) |
| AI&DS | II-I | 23CS3P01 DBMS Lab | CSE, IT, AI&ML, CS&BS |
| AI&DS | III-II | 23OE6T03 Water Supply Systems | CSE, IT, CS&BS |
| EEE | III-I | 23OE5T09 Entrepreneurship Development & Venture Creation | CSE, IT, CS&BS |
| EEE | III-II | 23OE6T03 Water Supply Systems | CSE, IT, CS&BS |

### 2.9 Housekeeping

- 185 activity / support period assignments are tagged R23 and inflate curriculum counts.
- 40 EEE assignments (II-I: 13, III-I: 15, IV-I: 12) carry the old department name "Electronics and Electrical Engineering".
- 3 assignments match nothing official: Open Elective-III and Open Elective-IV (AI&DS IV-I), Prompt Engineering Lab (CSE IV-I).
- 1 incomplete record: `ENG LAB` (no course link, no L/T/P hours).

---

## 3. VWU

All findings here are internal inconsistencies. None is measured against an official VWU curriculum.

### 3.1 Position by department

| Department | Assignments | Semesters with subjects |
|---|---:|---|
| CIVIL | 110 | 8 of 8 |
| AI&DS | 101 | 8 of 8 |
| AI&ML | 100 | 8 of 8 |
| CSE | 98 | 8 of 8 |
| IT | 95 | 8 of 8 |
| ECE | 95 | 8 of 8 |
| EEE | 93 | 8 of 8 |
| ME | 92 | 8 of 8 |
| CYBER | 91 | 8 of 8 |
| VLSI | 2 | **1 of 8** (only Counselling and Library, in III-I) |

### 3.2 Same name under more than one code (61 names)

Not all of these are errors. They fall into three groups, which need very different effort. The grouping below is this report's reading of the codes, to help prioritise; the Dean's decision is still needed.

**A. Probably fine: first-year subjects with a I-I and a I-II code.** Half the branches take the subject in I-I and half in I-II, each under that semester's code.

Engineering Physics (+ Lab), Communicative English (+ Lab), Engineering Workshop, Engineering Graphics, Chemistry (+ Lab), Basic Electrical & Electronics Engineering, Basic Civil and Mechanical Engineering, Electrical & Electronics Engineering Workshop, Health and Wellness, Yoga and Sports, NSS/Community Service.

**B. Probably fine: each branch has its own code for a common title.** For example Constitution of India (7 codes), Technical Paper Writing & IPR (5), the internship and project titles, Tinkering Lab (3).

**C. Check first: something besides the code looks wrong.**

| Subject | What stands out |
|---|---|
| Deep Learning | 5 codes. One is the short code `DL` with **0 credits**, assigned to CIVIL in **both II-I and III-I**. |
| Microprocessors & Microcontrollers | 5 codes, one of them the informal `MPMC` (AI&DS, AI&ML III-II). |
| Python Programming Lab | 4 codes, **credits differ (2 and 1)**, and `UGCS3K0623` has **no marks set**. |
| Machine Learning Lab | 3 codes, **credits differ (1.5 and 2)**. |
| Data Structures Lab | 2 codes, **credits differ (1.5 and 2)**. |

The complete list of 61, with every code and department, is Issue 1 in the VWU Dean report.

### 3.3 Marks missing (5 subjects, High)

Internal, external and total are all blank.

| Code | Subject | Department and semester |
|---|---|---|
| `UGIT0T0323` | Principals of Database Management Systems | EEE III-II |
| `UGCS0T0323` | Principles of Database Management Systems | ECE III-II |
| `UGEE0T0323` | Fundamentals of Electric Vehicles | ME III-II |
| `UGEC0T0123` | Microprocessors And Microcontroller | IT III-II |
| `UGCS3K0623` | Python Programming Lab | AI&DS, CSE, CYBER, IT II-I |

The first two look like the same subject under two codes. The audit's name check did not pair them because one is misspelled "Principals", so **the count of 61 duplicate names may be low** where spellings differ.

### 3.4 Type does not match the code (1)

`UGME4P0623` Design Thinking & Innovation has a practical (P) code but is stored as Theory. It is assigned in **all 9 running branches** (II-II), and type drives timetable, attendance and Mid exam handling, so the impact is wider than one row suggests.

### 3.5 Codes not in the R23 pattern (15)

| Code | Subject | Credits | Where |
|---|---|---:|---|
| `REC` | Renewable Energy Sources | 3 | AI&DS, AI&ML, CIVIL III-I |
| `MPMC` | Microprocessors & Microcontrollers | 3 | AI&DS, AI&ML III-II |
| `POS` | Principles of Operating Systems | 3 | ECE, ME III-I |
| `EWEC` | Electrical Wiring Estimation and Costing | 3 | CIVIL III-II |
| `PP` | Python Programming | 0 | AI&DS, AI&ML, CSE, CYBER II-I |
| `DL` | Deep Learning | 0 | CIVIL II-I, III-I |
| `FSD1L` | Full Stack Development - I Lab | 0 | AI&DS, AI&ML II-II |
| `ES` | Employability Skills | 0 | AI&DS, AI&ML III-II |
| `CP` | Competetive Programming | 0 | AI&DS, AI&ML III-II |
| `MINI` | Mini Project | 0 | EEE II-II, III-II |
| `CODING` | Coding | 0 | IT III-II |
| `TC` | Technical Communication | 0 | CIVIL III-II |
| `EC` | English Communication | 0 | CIVIL III-II |
| `NASSCOM` | NASSCOM | 0 | ECE II-I |
| `CS` | Case Study | 0 | EEE II-I |

The four 3-credit ones are the urgent ones: they are credit-bearing, so they count in SGPA and will need to match the code on University results.

### 3.6 Department with almost no subjects

VLSI has no subjects in I-I, I-II, II-I, II-II, III-II, IV-I or IV-II. Confirm whether it runs R23 at all.

### 3.7 Activity periods stored as subjects (19)

PT, TP, SPORTS, CC, MIN, ST, TT, ROC, CSKILLS(WINNIFY), QNX, GATE, APT, COUN, HON, DTHCL, WIN, TT(WINNIFY), CRT, LIB.

---

## 4. Impact and priority

| Priority | College | Issue | What goes wrong if left |
|---|---|---|---|
| 1 Critical | VIT | `23IT5T04` holds what looks like a different subject | Attendance and marks recorded against the wrong subject |
| 2 High | VIT | 80 wrong-code assignments, 29 missing codes | University results arrive by official code and may not match the student's subject |
| 3 High | VIT | 12 official subjects not assigned | No faculty, timetable, attendance or marks for them |
| 4 High | VWU | 5 subjects with blank marks | Marks setup and reports incomplete |
| 5 High | VWU | 4 credit-bearing subjects on informal codes | Results may not match; SGPA affected |
| 6 High | VWU | 61 repeated names, especially group C | Allotment, attendance and results split where the copies are really one subject |
| 7 High | VWU | VLSI has 7 empty semesters | Department cannot operate on R23 |
| 8 Medium | VWU | Design Thinking stored as Theory | Wrong timetable / attendance / Mid handling in 9 branches |
| 9 Medium | VIT | 11 codes in unexpected places, 5 duplicated short codes | Unreliable reports by code |
| 10 Low | Both | Activity periods tagged R23; EEE old name | Inflated counts, confusing lists |

---

## 5. Points where the audits disagree

Read these before anyone acts on the 15/12 action plan.

1. **There is no duplicate EEE department at VIT.** The 15/12 audit (V6, Step 7) proposes merging two departments. The 16/12 cross-check found one department with an old name on some rows. **Do not run a department merge**; only the name needs refreshing.
2. **The duplicate short codes must not be merged into one record per code.** The 15/12 audit (Step 3) and the cross-check (section 2) say keep one record per code. But `DL`, `PE`, `IOT` and `SADP` have *different official codes in different departments*, so merging would put departments together again. The Dean report has the right fix: move each department to its own official code.
3. **"Create the missing codes" mostly means un-merging.** The 15/12 audit treats the missing codes as never created. Most were merged into another record, so each one needs its assignments, timetable, attendance and marks separated, which is a larger job than creating a subject.
4. **The count of missing codes changed.** 41 on 15/12, 29 in the 16/12 Dean report, after the internship subjects were created or assigned.
5. **VWU's semester mismatches are not findings.** The 15/12 audit lists 101 "wrong semester" rows for VWU, but it compared VWU with VIT's curriculum by name. The 16/12 VWU report rightly drops them.

---

## 6. Recommended order of work

### VIT

1. Ask the IT HOD what is actually taught under `23IT5T04`. Nothing else on that record should change first.
2. Get the Dean's decision on separating the 28 merged subjects and on the 80 code pairs.
3. Fix one department end to end as a pilot (create or separate codes, move assignments with their timetable, attendance and marks), with a dry run and a backup. Verify it, then do the other eight.
4. Assign the 12 missing subjects. The 8 whose records already exist can go earlier, once the elective choices are confirmed.
5. Retire short-code records only after nothing references them.
6. Housekeeping last: EEE name, activity-period flags, `ENG LAB`.

### VWU

1. **Request the official R23 course structure from the University.** This unblocks a real audit.
2. In parallel, no curriculum needed: get the marks for the 5 blank subjects, decide Theory or Practical for Design Thinking, confirm VLSI's status.
3. Get official codes for `REC`, `MPMC`, `POS`, `EWEC`.
4. Review group C of the repeated names. Leave groups A and B until the course structure arrives.
5. Do not change any other VWU code until then.

---

## 7. Decisions needed

| # | Question | From | College |
|---|---|---|---|
| 1 | What is taught under `23IT5T04`: DWDM or the MOOC? | IT HOD | VIT |
| 2 | Should the 28 merged subjects be separated back into their official codes? | Dean Academics | VIT |
| 3 | Are the 80 proposed code pairs correct? | Dean Academics | VIT |
| 4 | For the unassigned open electives, is the official option the one actually offered? | Dean / HODs | VIT |
| 5 | Can the University send its official R23 course structure? | Dean Academics | VWU |
| 6 | Internal / external / total marks for the 5 blank subjects? | Dean / Exam Cell | VWU |
| 7 | Is Design Thinking & Innovation theory or practical? | Dean Academics | VWU |
| 8 | Does VLSI run R23? | Dean Academics | VWU |
| 9 | Keep activity periods as non-curriculum periods? | Dean Academics | Both |
