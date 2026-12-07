"use client";

import { PermissionsWorkspace } from "@/components/studentPermissions/PermissionsWorkspace";

export default function Page() {
  return <PermissionsWorkspace mode="student" tabs={["new", "mine", "section"]} title="Student Permission Requests" description="Submit permission requests for academic activities, events, internships and other purposes, and track their approval status." />;
}
