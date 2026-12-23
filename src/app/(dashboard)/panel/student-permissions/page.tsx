"use client";

import { PermissionsWorkspace } from "@/components/studentPermissions/PermissionsWorkspace";

export default function Page() {
  return <PermissionsWorkspace mode="faculty" tabs={["new", "mine", "inbox", "register"]} title="Student Permissions" description="Student requests requiring faculty approval, including permission applications submitted by faculty on behalf of students for participation in activities and events." />;
}
