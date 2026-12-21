"use client";

import { PermissionsWorkspace } from "@/components/studentPermissions/PermissionsWorkspace";

export default function Page() {
  return <PermissionsWorkspace mode="faculty" tabs={["inbox", "register", "oversight", "new", "routing"]} title="Student Permissions" description="Review and approve student permission requests within your department and manage the associated approval workflow and routing rules." />;
}
