# Teaching Assignments & Timetable Slots — Plain-Language Issues & Fix Plan

**Purpose:** This document explains every identified issue across **Teaching Assignments**, **Timetable Slots**, and **Attendance Grouping** in simple, everyday college terms with real-world examples (no code), along with the proposed phase-by-phase fix plan and open product decisions.

> For exact technical file paths, line numbers, schemas, database queries, and architectural scorecards, see [audit-teaching-assignments.md](./audit-teaching-assignments.md).

---

## Phase 1: Attendance Issues

### 1. Classes Separated by Lunch or Short Break Get Combined Into One Attendance
- **Issue IDs:** `EDGE-01`
- **What is wrong:** Right now, the system only checks *"Is Period 5 right after Period 4?"* It does **not** check whether there was a Lunch Break or Short Break in between. Because of this, it treats both periods as one continuous block.
- **Example:** Suppose Ravi Sir teaches **2nd Year CSE-A** in **Period 4 (11:50 AM–12:40 PM)**, then everyone goes for **Lunch (12:40 PM–1:30 PM)**, and he teaches the same class again in **Period 5 (1:30 PM–2:20 PM)**.
  - **What happens now:**
    - On his **Mark Attendance** screen, it shows one combined card (`11:50 AM – 2:20 PM`), and he marks both hours in one go.
    - The system unlocks **Period 5** attendance at **11:50 AM** (before lunch even starts) and treats Period 4 as "on time" even if submitted after lunch at **2:20 PM**.
    - In **HOD / Principal Attendance Completion** and **Late Marking**, both periods also show up combined instead of two separate classes.
- **How it should work:** Only combine periods when the first period's **end time** directly touches the next period's **start time** (no break gap in between). Whenever there is a break, show and validate them **separately** across Faculty Mark Attendance, HOD/Principal Completion, Late Marking, deadlines, and submission windows.

### 2. Lab Batches Get Merged in the HOD / Principal Completion Screen
- **Issue IDs:** `EDGE-02`
- **What is wrong:** On a faculty member's own Mark Attendance screen and in Late Marking, Batch 1 and Batch 2 are kept separate. However, the **HOD / Principal Attendance Completion** screen does not check the lab batch name when grouping consecutive periods.
- **Example:** If one faculty member handles **Batch A** in Period 1 and **Batch B** in Period 2 for the same lab, the HOD Completion screen merges them into a single card instead of keeping Batch A and Batch B separate.

---

## Phase 2: Timetable Validation Issues

### 3. A Faculty Member Can Be Double-Booked at the Same Clock Time Across Two Years
- **Issue IDs:** `EDGE-03`
- **What is wrong:** Because 1st Year, 2nd Year, and 3rd Year can run different bell timings, cross-section clash checking was turned off when pinning a period or publishing a timetable. The system does not verify whether the **actual wall-clock times overlap**.
- **Example:** Suppose **1st Year Period 3** runs **10:40–11:30 AM**, and **2nd Year Period 2** runs **10:20–11:10 AM**. If an HOD schedules Priya Ma'am in both classes on Monday, the system allows it without any warning — even though she cannot teach two classes simultaneously between **10:40 AM and 11:10 AM**.

### 4. Scheduling an Open Elective Across Multiple Sections Can Save Halfway and Break
- **Issue IDs:** `EDGE-04`
- **What is wrong:** When an Open Elective batch contains students from multiple sections (such as CSE-A, CSE-B, and IT-A), pinning or deleting its timetable period updates each section one by one instead of all together in one atomic step.
- **Example:** Suppose CSE-A and CSE-B get saved, and a brief server error stops IT-A from saving. Now CSE-A and CSE-B show the elective class on Monday Period 4, while IT-A does not — leaving IT-A students missing from that timetable period.

### 5. The "Do Not Allow Lab Across Breaks" Rule Gets Bypassed Automatically
- **Issue IDs:** `EDGE-07`
- **What is wrong:** Even if a college turns **OFF** *"Allow labs across breaks"* in Timetable Rules, manually dragging or adding a multi-period lab across a Lunch or Short Break automatically retries with breaks allowed and places it anyway.
- **Example:** College Admin turns **OFF** *"Allow labs across breaks"*. A Timetable Incharge drags a 3-hour lab onto Periods 4, 5, and 6 (spanning Lunch Break). Instead of blocking it, the system allows it with only a small heads-up note.

---

## Phase 3: Data Integrity Issues

### 6. Deleting an Assignment or Timetable Period Can Orphan Saved Attendance & Marks
- **Issue IDs:** `ISSUE-01`, `EDGE-05`
- **What is wrong:** When an HOD clears an entire timetable using **Reset Timetable**, the system checks whether attendance or mid/internal marks exist and blocks the delete. However, clicking **Delete** on a single subject assignment, Open Elective batch, or single timetable slot skips this attendance/marks history check.
- **Example:** A faculty member teaches half a semester, records 20 days of attendance and Mid-1 marks, and someone accidentally deletes that subject assignment row. The assignment vanishes immediately while those 20 days of attendance and marks remain orphaned in the database.

### 7. Deleting or Moving a Timetable Period Leaves Broken Leave-Substitute / Swap Links
- **Issue IDs:** `EDGE-09`
- **What is wrong:** When a faculty applies for leave and a substitute is approved (or two teachers swap a class), the record links to that specific timetable slot ID. Republishing an unchanged slot keeps the ID safe, but deleting the slot or shifting it to a different day/period leaves the substitute/swap record pointing to a missing slot.
- **Example:** Suresh Sir takes leave on Friday, and Ramesh Sir is approved as his substitute for Friday Period 2. On Thursday, the HOD moves Friday Period 2 to Saturday. On Friday, the substitute link points to a deleted slot.

### 8. Changing a Lab from "Batch-wise" to "Whole Class" Mid-Day Confuses Submitted Sheets
- **Issue IDs:** `EDGE-10`
- **What is wrong:** If a class incharge switches a lab between *Batch-wise (Batch 1 / Batch 2)* and *Whole Class* while an unsubmitted draft exists, the system refreshes the roster safely. However, if a faculty member already **submitted** attendance earlier that same day, there is no warning or check before switching modes.
- **Example:** At 10:00 AM, the Batch 1 teacher submits attendance for 30 students. At 11:00 AM, the class incharge switches the lab to *"Whole Class (60 students)"*. That submitted sheet remains saved for only half the section.

### 9. Changing a Faculty Member's Name Leaves Old Names in Drafts, Requests & Caches
- **Issue IDs:** `ISSUE-09`, `EDGE-11`
- **What is wrong:** When a faculty member updates their display name, it updates their active assignments and live timetable slots, but skips **unpublished timetable drafts**, **lending requests**, and the **60-second server cache**.
- **Example:** *"Mrs. K. Lakshmi"* updates her name to *"Dr. K. Lakshmi"*. Days later, the HOD publishes a saved timetable draft — and the live timetable reverts to showing *"Mrs. K. Lakshmi"*.

### 10. Office-Only Staff Can Still Be Assigned Through Lending or Replacement
- **Issue IDs:** `ISSUE-02`
- **What is wrong:** Direct assignment creation blocks **Office-Only** staff, but **cross-department lending** and **3 out of 4 faculty replacement flows** skip that check. In addition, cross-department lending writes outside a transaction without duplicate checks, the 6-faculty cap, or copying the semester number.
- **Example:** An HOD approves a cross-department request using an **Office-Only** clerk, OR replaces a teacher with an Office-Only staff member. Because the lend step also omits the semester number (`Sem 1` vs `Sem 2`), that assignment appears active in **both** semesters.

### 11. Marking a Faculty "Resigned" or "Retired" Leaves Their Classes & Feedback Live
- **Issue IDs:** `ISSUE-05`
- **What is wrong:** Updating a faculty member's status to **Resigned** or **Retired** clears leadership seats (such as HOD or Timetable Incharge), but leaves all current teaching assignments and timetable slots active.
- **Example:** A teacher resigns mid-semester. They remain visible on the live timetable, Attendance Completion still counts their classes as pending/not marked, and **students still see the resigned teacher in Student Subject Feedback**.

### 12. Replacing a Teacher Overwrites Past Marks Ownership & Loses History After 20 Swaps
- **Issue IDs:** `ISSUE-08`
- **What is wrong:** Replacing a faculty member edits the *same* assignment document in place, reassigns historical Mid/CEA/Internal marks to the new teacher's ID, and drops replacement history beyond 20 swaps. Moving past attendance sessions runs *after* the main save — if it fails, attendance sessions stay stuck on the old teacher with no automatic retry.
- **Example:** Teacher A taught Units 1–2 and entered Mid-1 marks. Teacher B replaces Teacher A for Units 3–5. Afterward, Mid-1 marks appear as if Teacher B created them.

### 13. Same Theory Subject Can Accidentally Be Given to 2–6 Teachers
- **Issue IDs:** `ISSUE-06`, `EDGE-08`
- **What is wrong:** Labs can be split across up to 6 faculty (for batches), and that same limit of 6 applies to ordinary **Theory** subjects with no warning when adding a second teacher.
- **Example:** In CSE-A, an HOD assigns Faculty X to *Operating Systems (Theory)* and later assigns Faculty Y by mistake. Both stay assigned to the same 60-student Theory class, and whichever marks attendance first blocks the other as *"Already Marked"*.

---

## Phase 4: API Consistency & Access Rules

### 14. Old ("Legacy") Creation Path Bypasses Every Safety Check
- **Issue IDs:** `ISSUE-03`
- **What is wrong:** An older assignment creation path (using Academic Year + Semester instead of a Section ID) saves directly to the database with **zero** checks.
- **Example:** Calling that old path can assign a **Retired** or **Office-Only** member, assign a subject outside the department's syllabus, or create duplicate records of the same class.

### 15. Past-Record Flag & Ended Semesters Are Not Locked Against Edits
- **Issue IDs:** `ISSUE-04`, `EDGE-05`
- **What is wrong:**
  1. Sending *"this is a past record"* from the client tells the server to skip Office-Only and availability checks (even for Timetable Incharges).
  2. After a semester ends and gets archived into **Past Semesters**, edits, deletions, teacher replacements, and timetable slot deletes are still allowed on that ended semester.
- **Example:** Odd Semester ended on November 15 and was archived. In December, someone edits or deletes a subject or timetable slot from Odd Semester — causing live data and the archived snapshot to disagree.

### 16. Role & Department Access Rules Differ Across Buttons
- **Issue IDs:** `ISSUE-07`
- **What is wrong:**
  - An HOD of **CSE** can call the section/year assignment list endpoint for **ECE** and read ECE's assignments.
  - **Principal / Vice Principal / Super Admin** are blocked ("403 Not Allowed") on the direct **Replace Faculty** action, while HODs and Timetable Incharges are allowed.
  - The two **Delete** assignment endpoints allow different roles, and cross-department request checks omit 1st-year year-wise HOD permissions.
- **Example:** A Principal steps in to replace a faculty member while an HOD is on leave, and the system refuses the Principal despite higher authority.

### 17. Mid-2 Subjects Activate on Day 1 If Exam Cell Hasn't Published Mid-2 Dates Yet
- **Issue IDs:** `EDGE-06`
- **What is wrong:** A timetable period can specify one faculty before Mid-1 and another for Mid-2. Currently, when Exam Cell publishes **Mid-1** dates (`Feb 10–15`) but has not published **Mid-2** dates yet, missing Mid-2 dates are treated as *"always active"*.
- **Example:** On **January 5** (before Mid-1 even begins), both the Mid-1 teacher and the Mid-2 teacher see the period open for attendance.

---

## Phase 5: Database Performance & Speed (20,000 Students & 2,000 Faculty Scale)

### 18. Missing Database Indexes for Timetable & Assignment Lookups
- **Issue IDs:** `ISSUE-09`, Section 9.5
- **What is wrong:** `firestore.indexes.json` currently has **zero** composite indexes for **Timetable Slots** or **Timetable Drafts**, and only 3 for **Teaching Assignments**.
- **Example:** At 9:00 AM when 2,000 faculty open **Mark Attendance**, multi-condition database queries must scan and merge single-field indexes manually, slowing down as data grows across semesters.

### 19. Reading Entire College Collections Instead of Only What Is Needed
- **Issue IDs:** `ISSUE-09`, Section 9.5
- **What is wrong:**
  - The Attendance Report reads **every teaching assignment across the entire college** just to build a filtered report.
  - Pinning a timetable slot or publishing a timetable re-reads **every course timing, every course, and every department** in the college without short-term caching.
- **Example:** Across 4 campuses / 20,000 students, generating one report or publishing one section timetable reads thousands of unrelated records, increasing latency and Firebase read costs.

---

## Summary of 6-Phase Fix Roadmap (Pending Confirmation)

| Phase | Goal | Key Actions |
|---|---|---|
| **Phase 1: Attendance** | Consistent period grouping & break handling | Create one shared continuity rule requiring exact time adjacency (`prev.endTime === next.startTime`) + matching `labBatch`; apply uniformly across Mark Attendance, HOD/Principal Completion, Late Marking, deadlines, and submission windows. |
| **Phase 2: Timetable Validation** | Clash prevention & atomic multi-section saves | Re-enable wall-clock overlap checks (`facultyOverlap`) in `pinSlot` and `publishDraft`; make multi-section Open Elective slot pin/delete atomic in one transaction; enforce `allowLabAcrossBreaks` properly. |
| **Phase 3: Data Integrity** | Zero orphan records or stale references | Enforce attendance/marks history checks on all single/elective/slot deletes; guard active leave substitutes/swaps; warn/protect submitted today-sheets on lab batch mode changes; fix name cascades & caches; enforce Office-Only & `RESIGNED`/`RETIRED` protections across lend & replace flows. |
| **Phase 4: API Consistency** | Uniform rules across legacy & active paths | Harden or close legacy `POST` bypass; lock `ENDED` semesters and server-validate `isPast`; align HOD/Principal/VP/Incharge permissions; fix Mid-1/Mid-2 activation windows. |
| **Phase 5: DB Optimization** | Multi-campus scale readiness | Add missing composite indexes in `firestore.indexes.json`; scope `attendance/report` reads; cache timings/courses/departments (`sharedPeek`); expire `facultySlots` on all writers; paginate unbounded endpoints. |
| **Phase 6: Testing & Audit Update** | Verification & documentation | Write unit, concurrency, and integration tests for all fixes; stabilize the `createAssignment` contention test; update [audit-teaching-assignments.md](./audit-teaching-assignments.md) with results and updated readiness verdict. |

---

## 3 Product Decisions Needed Before Implementation Begins

1. **Back-to-back Theory classes (no break):** If a teacher has two back-to-back periods of a **Theory** subject with **no break between them** (e.g., Period 1 `9:00–9:50` + Period 2 `9:50–10:40`), should they stay **combined** as one attendance card, or should **only Labs** combine while Theory periods always stay separate (1 sheet per period)?
2. **Double-booking across Years:** Should we block placing a faculty in two different years/sections whenever their **actual clock times overlap** (e.g., 1st Year `10:40–11:30` vs 2nd Year `10:20–11:10`), while still allowing the same period number if clock times do not overlap?
3. **Labs across Breaks rule:** When *"Allow labs across breaks"* is turned **OFF** in Timetable Rules, should manual drag/add across a break be **strictly blocked**, or allowed only if the user explicitly confirms?
