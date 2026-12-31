"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Avatar } from "@/components/shared/Avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useUnitSettings } from "@/components/officeUnits/UnitSettings";
import { supportingStaffDisplayName } from "@/lib/supportingStaff/supportingStaffDisplayName";
import { NON_TECHNICAL_STAFF_DESIGNATION_LABELS } from "@/types";
import type { SupportingStaffMember } from "@/types";

// The unit's head, at the top of the unit. Opens their profile when they are one of the unit's staff.
export function UnitHeadCard({ unit, members }: { unit: string; members: SupportingStaffMember[] }) {
  const { data } = useUnitSettings(unit);
  if (!data) return null;
  const head = data.head;
  const record = head ? members.find((m) => m.userUid === head.uid) : undefined;
  const box = "mb-6 flex items-center gap-4 rounded-lg border border-primary/40 bg-primary/5 p-4";

  if (!head) {
    return (
      <div className={`${box} justify-between`}>
        <p className="text-sm text-muted-foreground">No Unit Head selected for {unit}.</p>
        <Button variant="outline" size="sm" asChild><Link href={`/college-office/office-units?unit=${encodeURIComponent(unit)}&tab=settings`}>Select Unit Head</Link></Button>
      </div>
    );
  }

  const name = (record && supportingStaffDisplayName(record)) || head.name;
  const designation = record ? (NON_TECHNICAL_STAFF_DESIGNATION_LABELS as Record<string, string>)[record.designation] ?? record.designation : "";
  const details = [designation, record?.employeeId, record?.mobileNo, record?.collegeEmail].filter(Boolean).join(" · ");
  const body = (
    <>
      <Avatar name={name} />
      <div className="min-w-0 flex-1 space-y-1">
        <Badge>Unit Head</Badge>
        <p className="truncate text-base font-semibold text-foreground">{name}</p>
        {details && <p className="truncate text-sm text-muted-foreground">{details}</p>}
      </div>
    </>
  );
  return record ? (
    <Link href={`/college-office/non-technical-staff/${record.id}`} className={`${box} transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}>
      {body}
      <ChevronRight className="h-4 w-4 text-muted-foreground" />
    </Link>
  ) : (
    <div className={box}>{body}</div>
  );
}
