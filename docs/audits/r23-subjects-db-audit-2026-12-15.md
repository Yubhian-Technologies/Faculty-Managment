# R23 Subjects: Database vs Official List — Audit and Action Plan

**Date:** 2026-12-15
**Scope:** Live `subjects` and `subjectSemesterAssignments` for VIT (`colleges/fffeab8b168a4b449dea`) and VWU (`colleges/c3a1195c049c44ca9945`), compared with the official R23 tables in `r23_subjects_and_consistency_report.md` (lines 1–956: 623 branch-semester rows, 352 unique codes, 9 departments).
**Mode:** Read-only. Nothing in Firestore was changed.

---

## 0. Read this first: the two colleges are not the same kind of check

- The official list is **VIT's** R23 curriculum (Vishnu Institute of Technology, Autonomous).
- **VIT** uses the official `23xx…` codes, so a code-by-code comparison is reliable.
- **VWU** uses its own `UG…23` codes (for example `UGBS2T0423` = Engineering Physics). Code matching finds 0 of 352. VWU's comparison is **name-based**, so its numbers are approximate.
- VWU also has departments and subjects that are not in the official list: CSE [Cyber Security], Minors, Placement Training, Cambridge Course, Seminar / Research Oriented Class, and several Agentic AI / Quantum / Blockchain electives.

**Decision needed (see Section 6, Q1):** Should VWU follow the VIT official R23 list at all? If not, most VWU "not official" findings are expected and the plan changes.

---

## 1. Summary

| Check | VIT | VWU |
|---|---:|---:|
| R23 subject docs | 387 | 465 |
| Unique R23 codes | 381 | 465 |
| Duplicate code groups | **5** | 0 |
| R23 docs whose code is not in the official list | **76** | n/a (own scheme) |
| Official codes with no R23 subject doc | **41** | n/a (own scheme) |
| Credit mismatches (same code) | 0 | n/a |
| Name mismatches (same code) | **6** | n/a |
| R23 semester assignments | 792 | 873 |
| Assignments with an orphan `subjectId` | 0 | 0 |
| Semester mismatch, same code (code-based) | **0** | n/a |
| Assignments matched by name to official | 629 (544 exact, 85 fuzzy) | 536 (445 exact, 91 fuzzy) |
| Assignments with no official match for their department | 163 | 337 |
| Official slots with no matching assignment | 162 | 227 |
| Same name, different semester (name-based) | 68 | 101 |
| Departments that map to the official list | 9, plus **1 extra EEE duplicate** | 9, plus CYBER and VLSI (not official) |

The name-based counts come from fuzzy name matching and include false positives. For VIT, the code-based check is authoritative: it found **no semester errors** on any code that exists in the official list.

**Correction to the existing audit section** (`r23_subjects_and_consistency_report.md` lines 958+): it no longer matches the live data. It states 13 duplicate groups (now 5), 34 unused R23 docs and 16 missing subjects (now 41 official codes without a doc). Its "0 orphan refs" was measured differently. The corrected figures are above, and that section should be replaced with a pointer to this report.

---

## 2. VIT findings (code-based, reliable)

### V1. Duplicate subject docs with the same code — High
Five codes have two or more R23 docs. Each doc can hold its own assignments, so timetables and attendance split across them.

| Code | Docs | Names in DB |
|---|---:|---|
| `PE` | 2 | "Prompt Engineering" / "Prompt Engineering / SWAYAM Plus - Certificate program…" |
| `IOT` | 2 | "Internet of Things" (×2) |
| `HRPM` | 2 | "Human Resources & Project Management" / "Human Resource & Project Management" |
| `SADP` | 2 | "Software Architecture & Design Patterns" / "… (PE-IV)" |
| `DL` | 3 | "Deep Learning" (×3) |

### V2. Official 4-1 codes unused; acronym docs used instead ("split brain") — High
This is the largest problem. 76 R23 docs carry a code that is not in the official list at all. They are informal short codes, mostly in 4-1 and the electives. Examples:

| Acronym in DB | Official code it should be | Notes |
|---|---|---|
| `ACM` | `23HS7T01` Advance Construction Management | official doc missing |
| `CMC` | `23EC7T01` Cellular & Mobile Communications | official doc missing |
| `VLSI` | `23EC7T02` Low Power VLSI Design | official doc missing |
| `CI`, `COI` | `23HS7A01` Constitution of India | two acronym docs |
| `POSE`, `PSE`, `SE` | `23OE7T21` Principles of Software Engineering | three acronym docs |
| `QC` | `23CS7T09` (CSE) / `23AM7T03` (AI&ML) | one code, two official codes |
| `RL` | `23AM7T01` Reinforcement Learning | official doc missing |
| `AM` | `23CS7T06` Agile Methodologies | official doc missing |
| `WNF` "Winnify" | not in official list | assigned to 9 departments, S4 |
| `PE LAB`, `DS-DIP-LAB`, `PELAB` | `23CS7P01` / `23EC7P01` / … | lab docs |
| `LIBRARY`, `CLUB ACTIVITIES`, `SPM`, `NLP`, `OR`, `MS`, `RAE`, `EIA`, `OS`, `DIP`, `SM`, `OM`, `EV`, `EDS`, `EACM`, `GTE-II`, `SEC`, `PSOC`, `PSS-LAB`, `MECH-LAB`, `MECTR`, `CAD/CAM`, `CAD/CAM-LAB`, `BDA`, `PDD`, `SWM`, `DEVOPS`, `DV`, `RPA` | the official `23xx…` codes in the audit tables | see Section 4, step 4 |

Some acronyms are already linked to live timetables and teaching assignments, so the fix must re-point them, not just delete them.

### V3. Official codes with no R23 subject doc — High (41 codes)
Grouped by reason:

- **Community Service Internships** (`23CE5I01`, `23EE5I01`, `23ME5I01`, `23EC5I01`, `23CS5I01`, `23IT5I01`, `23AM5I01`, `23CB5I01`): 3-1, 8 branches.
- **1-2 activity labs:** `23BS2P05` Health and Wellness, Yoga and Sports; `23BS2P06` NSS/NCC/Scouts & Guides.
- **4-1 and elective codes:** `23HS7T01`, `23CE7T08`, `23CE7P01`, `23EE7T01`, `23HS7T02`, `23EE7T04`, `23EE7T05`, `23OE7T24`, `23EE7P01`, `23EE7I01`, `23ME7T02`, `23ME7T07`, `23ME7P02`, `23ME7I01`, `23HS7T03`, `23EC7T01`, `23HS7T04`, `23EC7T02`, `23EC7T08`, `23OE7T20`, `23EC7P01`, `23CS7T06`, `23CS7T09`, `23OE7T02`, `23CS7I01`, `23IT7T09`, `23IT7I01`, `23AD7T07`, `23AM7T01`, `23AM7T03`, `23AM5I01`, `23HS7T06`. These are the codes the acronyms in V2 should link to.

### V4. Wrong code or name on a subject — High
- **`23IT5T04`** (`cs_cd3041c72b0acb5f7807d691`): DB name is "Data Warehousing and Data Mining". Official 3-1 IT is "12 week MOOC Swayam/NPTEL course recommended by the BoS". It has about 51 live references. Either the doc holds the wrong subject, or the name is wrong. Check it against the timetable before any change.
- **Name differences on the same code (6):**
  - `23HS3A01` "Environmental Science (Audit Course)" vs "Environmental Science"
  - `23EC3P03` "Embedded Systems and IoT Lab" vs "Embedded Systems and IoT"
  - `23HS5P01` "Soft Skills Lab" vs "Soft skills"
  - `23CS3P04` "Data Structures using Python Lab" vs "Data Structures using Python"
  - `23HS3T01` "Universal Human Values 2: Understanding Harmony and Ethical Human Conduct" vs "Universal Human Values II"
  - `23IT5T04` (above)
- **Credits:** no mismatches on the same code.

### V5. Official code placed on the wrong branch — Medium
Assignments that use another branch's code for the same subject, found by the code-based check:

- `23EE1P01` ENGINEERING WORKSHOP is used at **1-2 (S2)** for ME, ECE, AI&DS, AI&ML and EEE. The official 1-2 workshop for ME/ECE/AI&ML/AI&DS is `23ME2P02`; `23EE1P01` is the EEE 1-1 workshop.
- `23BS1P06` NSS/NCC is assigned at **1-2** for AI&ML, ME and ECE, and at **1-1** for AI&DS. The official code is `23BS2P06` at 1-2, and `23BS1P06` is official only for CIVIL / CSE / IT / CS&BS at 1-1. Check whether this is a code typo.
- `23IT2T01` is named "Advanced Data Structures & Algorithm Analysis Lab" at **S4** for IT / AI&ML / CS&BS / CSE. Official S2 is `23IT2T01` DATA STRUCTURES, so the name is wrong on the doc.

### V6. Extra Electrical department — High
VIT has **two** departments that map to EEE:
- "Electrical and Electronics Engineering" (12 R23 assignments)
- "Electronics and Electrical Engineering" (23 R23 assignments)

Each subject is split across the two. Confirm which is real, then merge the other's assignments and timetables into it and retire it. Department merges touch timetable, teaching load and Year scope, so this needs a dedicated, dry-run-first step.

### V7. Non-curriculum rows tagged as R23 — Low
`H/M`, `SEMINAR`, `CRT`, `COUNSELLING`, `LIBRARY`, `MENTORING`, `SPORTS`, `GATE`, `FRENCHLANGUAGE`, `ENGLAB`, `WNF`, `CLUB ACTIVITIES` carry `regulation: "R23"`. They inflate R23 counts. Mark them as non-curriculum (`NON_TEACHING` or a flag), not delete them.

---

## 3. VWU findings (name-based, approximate)

VWU has no duplicate codes, no credit or name mismatches on its own codes, and no orphan references. Its differences from the VIT official list fall into four groups.

### W1. Its own curriculum (expected, pending Q1)
- Departments not in the official list: **CSE [Cyber Security]** and **Electronics Engineering [VLSI Design & Technology]**.
- Subjects not in the official list (examples): Agentic AI, Quantum Science and Technology, Blockchain Technology, Computer Vision, Reinforcement Learning, Cyber Laws and Security Policies, Intrusion Detection and Prevention System, Wireless Sensor Networks, Ethical Hacking, Cloud Computing Lab, Minors (all branches), Placement Training / Training & Placement, Cambridge Course, Seminar / Research Oriented Class, Skill Training, Technical Talks, Communication Skills (Winnify), IELTS, QNX Training.

### W2. Same subject, different semester (name-based, 101 rows)
Largest groups (each may be a real error or a legitimate VWU re-ordering):

- **Engineering Physics** at S2 in EEE / ME / ECE, S1 in the official list.
- **Engineering Workshop / Electrical & Electronics Engineering Workshop** at S2 in several branches (official S1 for those branches).
- **Database Management Systems** and its lab at **S4** (official S3) for IT, CSE, CSE [AI&ML].
- **Communicative English / Communicative English Lab** at S2 in IT and CIVIL (official S1).
- **Health and Wellness, Yoga and Sports** and **NSS / Community Service** swapped between S1 and S2 in several branches.
- **Basic Civil and Mechanical Engineering** at S1 in CSE [AI&DS / AI&ML] vs official S2.
- **Electrical Circuit Analysis-II** and its lab at S3 vs S2 in EEE.
- **Power Systems-II** S5 vs S4; **Renewable and Distributed Energy Technologies** S6 vs S5; **Advanced Control Systems** S6 vs S4 (EEE).
- **Low Power VLSI Design** S7 vs S6; **Analog IC Design** S6 vs S5 (ECE).
- **Geotechnical Engineering-2** S7 vs S5; **Construction Technology and Management** S5 vs S7 (Civil).

### W3. Official subjects with no VWU match (227 slots, name-based)
Many are VWU's own equivalents under different names (for example "Geotechnical Engineering-2"). Others are real gaps. The full list is in `scratchpad/r23-name-audit.json` (field `missing`). Each needs a manual decision: equivalent under another name, missing, or not offered.

### W4. Placeholder and weak-spot names
- **Placement Training** appears under EEE, CSE, CSE [Cyber Security] and Civil, with different names in other branches.
- **"Cambridge Course"** is a placeholder name in five branches.
- **"Minors"** is a placeholder in four branches with no code.

---

## 4. Action plan

Do the steps in order. Each write step is a dry run first, then a backup, then `--apply`, then a re-run of the audit. Nothing is written until the decisions in Section 6 are confirmed.

**Step 0 — Decisions (blocking).** Answer Q1–Q4 in Section 6.

**Step 1 — Fix the audit tooling (no data change).**
- `scripts/audit-r23-vs-official.mjs` reports "official rows: 0" because the markdown has CRLF line endings and the row regex ends in `\|$`. Fix: strip `\r` before parsing. Also extend it to VWU with name matching.
- Replace the stale audit section in `r23_subjects_and_consistency_report.md` (lines 958+) with a pointer to this report.

**Step 2 — VIT identity fixes (small, targeted).**
- Resolve `23IT5T04`: check its timetable and teaching assignments. Then either rename the doc to the BoS MOOC, or move the DWDM assignments to a DWDM doc and create the MOOC doc. Use the existing Rename flow (`SubjectMasterService.beginRename`), not a direct write.
- Align the 6 name differences to the official titles through the same Rename flow. Rename keeps `previousCodes`, so results import still matches.

**Step 3 — VIT duplicate codes (5 groups).**
For each group, keep the canonical doc (highest reference count and the official code). Repoint every assignment, timetable slot, draft slot, attendance session and mark from the duplicate `subjectId` to the canonical one, then delete the duplicate. `scripts/merge-subjects.mjs` already exists in the repo (it shows as modified in git status), so review it before use, dry-run first, with a backup.

**Step 4 — VIT acronym → official code (the 4-1 split brain).**
- For 1-to-1 mappings (`ACM`→`23HS7T01`, `VLSI`→`23EC7T02`, `CMC`→`23EC7T01`, and so on): create or rename the official doc, re-point the acronym's references, then delete the acronym doc.
- For shared acronyms (`QC`, `DL`, `PE`, `IOT`, `SADP`, `HRPM`, `BDA`): route each reference by its branch. Example: `QC` in CSE → `23CS7T09`; `QC` in AI&ML → `23AM7T03`.
- For non-curriculum codes (`WNF`, `LIBRARY`, `CLUB ACTIVITIES`, `CRT`, `SEMINAR`, and so on): keep them but mark them non-curriculum (V7). Do not merge them into curriculum subjects.

**Step 5 — VIT missing official docs (41 codes).**
Create the codes that Step 4 does not already cover (2 activity labs, 8 Community Service Internships, the 4-1 internship and MOOC codes) under the B.TECH catalog with `regulation: "R23"`, through `SubjectMasterService.create`. Assign them through `assign-by-code`, never through a direct write.

**Step 6 — VIT wrong codes and placements (V5).**
Confirm each case against the timetable first: the `23EE1P01` workshop on ME/ECE/AI&ML/AI&DS, the `23BS1P06` / `23BS2P06` swap, and the `23IT2T01` lab name. Then move the assignment to the correct official code and semester.

**Step 7 — VIT department duplicate (V6).**
Confirm which EEE department is real. Merge the other one's assignments, timetable and users into it, with a dry run and backup. Do this last, because it touches the most data.

**Step 8 — VWU (after Q1).**
- If VWU keeps its own curriculum: do not change codes. Record VWU's curriculum as its own source, and fix only the real errors in W2 (semester placements) after the VWU academic office confirms each one.
- If VWU must follow the official list: build a name-to-code map for every VWU row (manual review of the 227 missing and 337 unmatched), then apply the same Rename / assign flow as VIT. This is a large job; do it per branch.

**Step 9 — Verify.**
- Re-run the corrected audit. Expect: 0 duplicate groups, 0 acronym docs with live references, 0 official codes without a doc (VIT), 0 same-code semester mismatches, and 0 orphan references.
- Check the attendance, marks and timetable views for one branch per year after each step.

---

## 5. Risks

- Changing `subjectId` on live timetable slots, teaching assignments and attendance means the old session IDs stop matching. Repoint in one transaction per entity, and run the existing timetable consistency checks afterwards.
- `23IT5T04` has live attendance. The fix must not change the attendance of past sessions.
- The department merge (V6) changes Year and teaching scope. Run it only after Steps 2–6.
- Mark records and CIE sheets reference subject IDs. Check them against the Rename job's collection list (`RENAME_STEPS`) before merging duplicates.

---

## 6. Questions for you

1. **Q1 — Source of truth for VWU.** Should VWU follow the VIT official R23 list (this file), or keep its own curriculum? This decides whether Section 3 is a fix list or just documentation.
2. **Q2 — `23IT5T04`.** Which is correct: the doc holds DWDM and its timetable is DWDM (so the MOOC needs a new doc), or the doc is the MOOC (so only the name is wrong)?
3. **Q3 — EEE duplicate (V6).** Which of the two departments, "Electrical and Electronics Engineering" or "Electronics and Electrical Engineering", should survive?
4. **Q4 — Non-curriculum codes (V7).** Should `WNF`, `LIBRARY`, `CLUB ACTIVITIES` and the timetable filler codes be kept as non-curriculum subjects, or deleted?

---

## 7. What was checked and how

- **Official list:** parsed from `r23_subjects_and_consistency_report.md` lines 1–956 (CRLF-safe): 623 rows, 352 codes, 9 departments.
- **VIT:** code-based comparison (`scratchpad/r23-audit.mjs`, output `scratchpad/r23-audit.json`) and name-based comparison (`scratchpad/r23-name-audit.mjs`, output `scratchpad/r23-name-audit.json`).
- **VWU:** name-based only (same scripts).
- **Not checked in this pass:** timetable, attendance and mark reference counts per doc (the earlier audit's reference numbers are not re-verified here), and the VIT R26 subjects.
- **Read-only:** both scripts only read `subjects`, `subjectSemesterAssignments` and `departments`. They write only to the scratchpad.
