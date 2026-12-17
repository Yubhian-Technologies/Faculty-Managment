"use client";

import { FeePermissions } from "@/components/fees/FeePermissions";

// HOD > Fee Permissions: time to pay (a new date, or two payments) for students of the HOD's departments.
export default function HodFeePermissionsPage() {
  return <FeePermissions description="Extend a fee due date for a student of your department, or split it into two payments on two dates." />;
}
