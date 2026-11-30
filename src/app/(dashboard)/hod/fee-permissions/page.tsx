"use client";

import { FeePermissions } from "@/components/fees/FeePermissions";

// HOD > Fee Permissions: time to pay (a new date, or two payments) for students of the HOD's departments.
export default function HodFeePermissionsPage() {
  return <FeePermissions description="Give a student of your department time to pay the fee due: a new date, or two payments on two dates." />;
}
