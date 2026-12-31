# Filters: Load Button and Label Formats (27/12/2026)

## Scope

A source scan (not a browser test) for components where changing a control starts a data request. It found **132** such components: **12** used the shared Load button, **120** did not (a few of those have their own, such as Leave History). The scan counts form pickers, tabs and week arrows too, so not every row is a report filter.

## Given a Load Button

| Screen | Filters |
|---|---|
| location-dept-head/attendance/reports | From, To, Department, Shift |
| location-staff-admin/departments/[id] | Reports tab: From, To, Shift |
| AccountsPayments | Status, From, To |
| management/faculty/[collegeId]/principal/attendance | Month, Year |
| management/faculty/[collegeId]/vice-principal/attendance | Month, Year |
| management/faculty-attendance | Month, Year |
| MonthGrid | From Date, To Date |
| StudentAttendanceDashboard | Department, Year, Section, Period, From, To |

Hostel search boxes (allot, representatives, incident report, temporary allocation) now send one request after typing stops instead of one per letter.

## Label Formats in Filters

| Filter | Before | Now |
|---|---|---|
| Semester, beside a Year filter | II-I, Sem I, Semester 2, Semester 2-1, Semester II-I | Semester I |
| Semester, no Year filter | II-I, 3/8, II Year - Sem I | II Year - Semester I |
| Year | 1st Year, Year 1, I Year | I Year |
| All option | All departments, ALL | All Departments |

Stored values, tables, exports and PDFs still use their earlier formats (II-I).

## Still Fetching on Change (Not Changed)

Mostly single pickers, navigation and dependent option lists. These were not each tested; review any that feel slow.

| File | Component | Controls |
|---|---|---|
| app/(dashboard)/academics/subject-assignments/page.tsx | SubjectAssignmentsPage | regulation |
| app/(dashboard)/accounts/page.tsx | AccountsDashboard | fresh |
| app/(dashboard)/college-office/faculty-monthly-attendance/MarkDay.tsx | MarkDay | date |
| app/(dashboard)/college-office/faculty-monthly-attendance/MonthImport.tsx | MonthImport | month |
| app/(dashboard)/college-office/faculty-monthly-attendance/Summary.tsx | Summary | year, month, range |
| app/(dashboard)/college-office/fees/concessions/page.tsx | OfficeConcessionsPage | year |
| app/(dashboard)/college-office/students/page.tsx | OfficeStudentsContent | appliedFilters |
| app/(dashboard)/exam-cell/attendance-report/page.tsx | ExamCellAttendanceReportPage | departmentId, courseName, semester |
| app/(dashboard)/exam-cell/mid-question-paper/page.tsx | BankPaperGenerator | planId |
| app/(dashboard)/exam-cell/mid-timetable/page.tsx | MidTimetableListPage | year, courseKey |
| app/(dashboard)/exam-cell/semester-results/import/page.tsx | ImportSemesterResults | courseKey, examType, semester, year, batch |
| app/(dashboard)/finance/budget/report/page.tsx | FinanceBudgetReportPage | scope |
| app/(dashboard)/finance/indent-approvals/page.tsx | FinanceIndentApprovalsPage | scope |
| app/(dashboard)/finance/purchase-clearance/page.tsx | FinancePurchaseClearancePage | scope |
| app/(dashboard)/hod/budget/BudgetForm.tsx | BudgetForm | academicYear |
| app/(dashboard)/hod/sections/new/page.tsx | NewSectionPage | pickedTopDepartment, departmentId |
| app/(dashboard)/hod/sections/[id]/edit/page.tsx | EditSectionPage | pickedFacultyDept |
| app/(dashboard)/hod/settings/sub-departments/page.tsx | SubDepartmentsSettingsPage | pickedDept |
| app/(dashboard)/hod/students/page.tsx | HodStudentsContent | applied |
| app/(dashboard)/hod/subjects/page.tsx | HODSubjectsPage | pickedCourseKey, pickedDeptId, pickedYear, applied |
| app/(dashboard)/hod/supporting-staff/new/page.tsx | NewHodSupportingStaffPage | staffCategory, pickedDepartment |
| app/(dashboard)/hod/teaching-assignments/page.tsx | TeachingAssignmentsPage | pickedTopDepartment, courseKey, year, selectedSemester, applied, assignForm, departmentFilter |
| app/(dashboard)/hod/timetable/page.tsx | SectionTimetable | year, courseKey |
| app/(dashboard)/hod/timetable/[courseId]/[year]/page.tsx | HODTimetableSectionsPage | pickedUnitKey |
| app/(dashboard)/hostel/students/page.tsx | HostelStudentsContent | tab, date |
| app/(dashboard)/hr/interviews/new/page.tsx | HrScheduleInterviewPage | vacancyId |
| app/(dashboard)/location-dept-head/attendance/page.tsx | LocationDeptAttendancePage | selectedShiftId, date |
| app/(dashboard)/location-staff-admin/attendance/page.tsx | LocationStaffAttendanceOverviewPage | selectedDeptId, date |
| app/(dashboard)/location-staff-admin/departments/page.tsx | LocationDepartmentsPage | activeView |
| app/(dashboard)/management/emergency-indents/page.tsx | ManagementEmergencyIndentsPage | refreshKey, collegeId |
| app/(dashboard)/management/event-requests/page.tsx | ManagementEventRequestsPage | tab |
| app/(dashboard)/management/fee-concessions/page.tsx | ManagementFeeConcessionsPage | view |
| app/(dashboard)/management/users/page.tsx | ManagementUsersPage | selectedLocationId |
| app/(dashboard)/panel/mark-attendance/page.tsx | MarkAttendancePage | expandedGroupId |
| app/(dashboard)/panel/topics-covered/page.tsx | TopicsCoveredPage | applied |
| app/(dashboard)/principal/hostel-students/page.tsx | PrincipalHostelStudentsPage | tab |
| app/(dashboard)/principal/internal-marks/page.tsx | PrincipalInternalBatches | applied, courseName, year, sections |
| app/(dashboard)/principal/special-faculty/page.tsx | CollegeSpecialFacultyPage | attDate, tab |
| app/(dashboard)/principal/students/page.tsx | PrincipalStudentsContent | applied |
| app/(dashboard)/scholarship/receipts/page.tsx | GovtReceiptsPage | year |
| app/(dashboard)/special-faculty/sports/page.tsx | CoachSportsWorkspacePage | attDate, attSessionId, selectedGameId, tab |
| app/(dashboard)/student/timetable/page.tsx | StudentTimetablePage | selectedSemester |
| app/(dashboard)/super-admin/users/page.tsx | UsersPage | selectedCollegeId |
| app/admin/status/page.tsx | WhatsappSection | range |
| components/academics/AssignByCodeStep.tsx | AssignByCodeStep | semester, year, deptId, subDeptId |
| components/academics/CourseYearTimingForm.tsx | CourseYearTimingForm | attempt |
| components/academics/SectionTimetable.tsx | SectionTimetable | weekStart |
| components/academics/SubjectsMatrixExplorer.tsx | SubjectsMatrixExplorer | selectedRegulation, selectedCourseKey |
| components/attendance/AttendanceReportView.tsx | AttendanceReportView | date, selectedDepartmentId |
| components/attendance/ClassDayRegister.tsx | ClassDayRegister | date, sectionId |
| components/attendance/FacultyAttendanceCompletionView.tsx | FacultyAttendanceCompletionView | selectedDepartmentId, date, selectedCourseId, mode, selectedSectionId, selectedFacultyId |
| components/attendance/FacultyAttendanceReportView.tsx | FacultyAttendanceReportView | sectionId, view |
| components/attendance/FacultyNotPostedView.tsx | FacultyNotPostedView | selectedDepartmentId |
| components/attendance/OnDutyDetailsDialog.tsx | OnDutyTag | open |
| components/attendance/SectionReportsView.tsx | SectionReportsView | sectionCourseYear |
| components/attendance/SubjectDayWiseNotMarkedPanel.tsx | SubjectDayWiseNotMarkedPanel | fresh, localSectionId, days, activeTab |
| components/bugReports/ReportsWorkspace.tsx | ReportsWorkspace | picked |
| components/classAdjustments/ClassAdjustmentsPanel.tsx | AdjustDialog | forId, date |
| components/college/PrincipalDashboardHome.tsx | PrincipalDashboardHome | filter |
| components/colleges/NavVisibilityCard.tsx | NavVisibilityCard | role |
| components/customNav/NavLayoutBuilder.tsx | NavLayoutBuilder | role, pickedCollege |
| components/eventRequests/EventRequestsWorkspace.tsx | EventRequestsWorkspace | tab |
| components/eventRequests/ReceiptView.tsx | ReceiptLink | open |
| components/exams/AllotSectionPanel.tsx | AllotSectionPanel | sectionId |
| components/exams/ExamConfigurationPanel.tsx | ExamCellConfigureForm | applied |
| components/exams/ExamMarksCategoriesCard.tsx | AddSubjects | courseKey |
| components/exams/MidBankDeadlinesCard.tsx | MidBankDeadlinesCard | year, courseKey |
| components/exams/MidMarksOverview.tsx | MidMarksOverview | planId |
| components/exams/MidSubjectSplitsCard.tsx | MidSubjectSplitsCard | courseKey |
| components/exams/PairedPlanCard.tsx | PairedPlanCard | time, planIds |
| components/exams/SectionMidMarksReport.tsx | SectionMidMarksReport | key, mid |
| components/faculty/ChangeCollegeEmailDialog.tsx | EmailForm | email |
| components/faculty/FacultyProfileCompletionView.tsx | FacultyProfileCompletionView | selectedCollegeId |
| components/faculty/FacultyTransferPage.tsx | FacultyTransferPage | toId, picked |
| components/functionalUnits/workspace/UnitPages.tsx | AttendanceDay | date |
| components/functionalUnits/workspace/UnitPages.tsx | AttendanceMonth | month |
| components/gatePasses/ApproverInbox.tsx | ApproverInbox | tab |
| components/hiring/NewOfferLetterForm.tsx | NewOfferLetterForm | form |
| components/hostel/AssetManagementTab.tsx | AssetManagementTab | blockFilter |
| components/hostel/CaretakersTab.tsx | CaretakersTab | blockFilter |
| components/hostel/HostelAttendanceTab.tsx | HostelAttendanceTab | blockId, date |
| components/hostel/HostelConsole.tsx | RoomsTab | blockId |
| components/hostel/HostelConsole.tsx | AllotTab | q, genderFilter, collegeId |
| components/hostel/HostelConsole.tsx | BedDialog | blockId |
| components/hostel/HostelConsole.tsx | RepsTab | q, assignBlockId, collegeId |
| components/hostel/IncidentReportsTab.tsx | IncidentFormDialog | studentSearch, collegeId |
| components/hostel/TempAllocationsTab.tsx | CreateTempAllocationDialog | blockId, studentQuery |
| components/invigilation/AssignPanel.tsx | AssignPanel | replacing, slotKey |
| components/invigilation/FreeFacultyPanel.tsx | FreeFacultyPanel | session |
| components/leave/LeaveApplyForm.tsx | LeaveApplyForm | lastDayHalf, firstDayHalf, toDate, fromDate, leaveTypeCode, fullDayMode, isHalfDay, halfDaySession, grantId, roleDept |
| components/leave/LeaveApprovalQueue.tsx | LeaveApprovalQueue | view |
| components/leave/LeaveHistoryReport.tsx | LeaveHistoryReport | month, applied, year |
| components/location/ShiftWiseAttendanceView.tsx | ShiftWiseAttendanceView | date |
| components/midBank/AssignSetters.tsx | AssignSetters | reloadKey |
| components/midBank/BankWorkspace.tsx | BankWorkspace | saveState, questions, parts, dirty |
| components/midPapers/PaperChoices.tsx | PaperChoices | planId |
| components/midPapers/PaperSetWorkspace.tsx | PaperSetWorkspace | saveState, q, dirty |
| components/monthlyReport/HodMonthlyReport.tsx | HodMonthlyReport | month, deptId |
| components/monthlyReport/PrincipalMonthlyReport.tsx | PrincipalMonthlyReport | month |
| components/openElectives/ElectiveAttendanceMarker.tsx | ElectiveAttendanceMarker | openKey |
| components/openElectives/OpenElectiveEnrollment.tsx | OpenElectiveEnrollment | groupId, applied |
| components/studentPermissions/PermissionRegister.tsx | PermissionRegister | chosen, studentId, status |
| components/studentProfile/StudentProfilesSearch.tsx | StudentProfilesSearch | q |
| components/students/lifecycle/DetainStudentsDialog.tsx | DetainStudentsDialog | sectionId |
| components/students/SemesterPromotionPanel.tsx | SemesterPromotionPanel | sectionId |
| components/students/StudentLifecycleActions.tsx | StudentLifecycleActions | dialog |
| components/students/StudentPromotionsPanel.tsx | StudentPromotionsPanel | sourceSectionId |
| components/timetable/FacultyTimetableLookup.tsx | FacultyTimetableLookup | departmentId, facultyId |
| components/timetable/IndividualTimetablePanel.tsx | IndividualTimetablePanel | viewWeekStart |
| components/timetable/TeachingAssignmentsEditor.tsx | TeachingAssignmentsEditor | selectedSemester, replaceDeptId |
| components/timetable/TimetableGridEditor.tsx | TimetableGridEditor | modeState, isEditing |
| components/visitorPasses/Desk.tsx | DeskRegister | date |
