"use client";

import { PermissionsWorkspace } from "@/components/studentPermissions/PermissionsWorkspace";
import { useCollegeViewOnly } from "@/hooks/useCollegeViewOnly";

export default function Page() {
  // The College Office reads every request of the college, never raises, decides or configures one.
  const viewOnly = useCollegeViewOnly();
  return viewOnly
    ? <PermissionsWorkspace mode="faculty" tabs={["oversight", "register"]} title="Student Permissions" description="Every student permission request in the college (view only)." />
    : <PermissionsWorkspace mode="faculty" tabs={["inbox", "register", "oversight", "new", "routing"]} title="Student Permissions" description="Monitor all student permission requests across the college and configure who approves them, and in what order." />;
}
