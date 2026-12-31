"use client";

import { useState } from "react";
import { AttendanceReportView } from "@/components/attendance/AttendanceReportView";
import { RegularizationInbox } from "@/components/attendance/regularization/RegularizationInbox";
import { PageHeader } from "@/components/shared/PageHeader";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";

// The College Office's view of the whole college's attendance, read-only: "Faculty" = the Principal's report
// (Department -> Course, HOD + faculty, month export); "Supporting Staff" = every supporting staff member of the
// college, all units - the College Office marks and corrects supporting staff's attendance there. Faculty marking /
// permissions stay with the Principal and HOD. "Regularizations" = the days Office-Only Faculty and supporting staff
// did not check in / out, with the reason or leave they sent (lib/attendance/regularization.ts), decided here.
// ?tab=regularize (notifications) opens it; the older ?tab=forgot link too. The chosen list is kept in the address
// (?tab=staff), so Back from a person's month returns to it.
export default function CollegeOfficeStaffAttendancePage() {
  const [view, setView] = useState<"college" | "staff" | "regularize">(() => {
    const tab = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("tab") : null;
    return tab === "regularize" || tab === "forgot" ? "regularize" : tab === "staff" ? "staff" : "college";
  });
  function choose(next: string) {
    setView(next as "college" | "staff" | "regularize");
    window.history.replaceState(window.history.state, "", next === "college" ? window.location.pathname : `${window.location.pathname}?tab=${next}`);
  }
  return (
    <div className="space-y-4">
      <SegmentedTabs
        value={view}
        onChange={choose}
        options={[{ key: "college", label: "Faculty" }, { key: "staff", label: "Supporting Staff" }, { key: "regularize", label: "Regularizations" }]}
      />
      {view === "regularize" ? (
        <>
          <PageHeader title="Regularizations" description="Days without a check-in or check-out, with the reason or leave sent. Decide them here." />
          <RegularizationInbox />
        </>
      ) : view === "college" ? (
        <AttendanceReportView
          key="college"
          title="Staff Attendance"
          description="Daily attendance of the college's faculty, verified by face and location."
          groupByDepartmentAndCourse
          reportScope="college"
        />
      ) : (
        <AttendanceReportView
          key="staff"
          title="Staff Attendance"
          description="Daily attendance of every supporting staff member of the college, verified by face and location. Use Mark to enter or correct a day for someone."
          reportScope="staff"
          allowManualMark
          monthlyViewBasePath="/college-office/staff-attendance"
        />
      )}
    </div>
  );
}
