---
paths:
  - "src/app/*/hod/holidays/**"
  - "src/app/*/panel/holidays/**"
  - "src/components/holidays/HolidaysView*"
  - "src/lib/college/holidayScope*"
---

# Holidays for some years / branches only

- `Holiday.years` / `Holiday.departments` (department NAMES; empty = whole college, unchanged). Set on Add / Edit Holiday ("Only For", not for compensatory holidays) and the import's optional Years / Branches columns (`readHolidayScope`, `cleanHolidayScope`). Rules pure in `lib/college/holidayScope.ts` (tests).
- **Students / classes:** closed when year matches (none = any) AND branch matches (none = any); a section's branches = its department + `secondaryDepartments`. `noClassReason` takes `who` (a class); without one, scoped holidays are ignored (other classes run). `sectionsOffOn` / `getSectionNoClassReason` (classDay.ts, 60 s cache, sections read only when such a holiday exists) drop those sections' periods in `currentPeriod.ts` (all three helpers), so Mark Attendance, the write gate, not-posted, dashboards and adjustments follow; report denominators, past import and leave cover pass the section too.
- **Faculty:** a day off only when `departments` names their department (`holidayAppliesToFaculty`, `facultyDepartmentOf`); years-only = students only. Check-in, today-status, leave day counting (applications, period coverage, attendance sync, monthly register) pass the department. Leave History Report holiday counts and payroll count whole-college holidays only.
- **Views:** students get only their own (holidays GET filters by `ownClassScope`); staff get all, with `offForMe` on scoped ones for the leave form preview. HOD `/hod/holidays` and Faculty `/panel/holidays` = `components/holidays/HolidaysView.tsx forStaff` (read-only, "Applies To" column, paginated). Student permissions' class days are still college-wide.
