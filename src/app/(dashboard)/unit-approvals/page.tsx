"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { PageHeader } from "@/components/shared/PageHeader";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { UnitAttendance } from "@/components/officeUnits/UnitAttendance";
import { UnitRequests } from "@/components/officeUnits/UnitRequests";
import { UnitSettings } from "@/components/officeUnits/UnitSettings";
import { UnitFaculty } from "@/components/officeUnits/UnitFaculty";

type Tab = "requests" | "faculty" | "attendance" | "settings";

// An office unit's leave and permission requests (its head or the College Office), and for a head the staff's
// attendance and the unit's settings. ?tab= opens one (a missed check-in notification links to attendance).
export default function UnitApprovalsPage() {
  return (
    <Suspense>
      <UnitApprovals />
    </Suspense>
  );
}

function UnitApprovals() {
  const params = useSearchParams();
  const { user } = useAuth();
  const inMenu = user?.role === "LIBRARY" || user?.role === "COLLEGE_STAFF";
  const [picked, setPicked] = useState<Tab | null>(null);
  const me = useQuery({
    queryKey: ["office-unit-me"],
    queryFn: async () => {
      const res = await fetch("/api/college/office-units/me");
      if (!res.ok) throw new Error("office-unit-me");
      return (await res.json()) as { heads: string[] };
    },
  });

  const heads = me.data?.heads ?? [];
  const asked = picked ?? (params.get("tab") as Tab | null);
  const tab: Tab = heads.length > 0 && (asked === "attendance" || asked === "settings" || asked === "faculty") ? asked : "requests";
  return (
    <div className="space-y-6">
      {/* The menu opens this page for a unit's own people, so only those who arrive from a link get Back. */}
      <PageHeader title="My Unit" description="Your unit's requests, faculty, attendance and settings." backHref={inMenu ? undefined : "/"} />

      {heads.length > 0 && (
        <SegmentedTabs value={tab} onChange={(k) => setPicked(k as Tab)} options={[{ key: "requests", label: "Requests" }, { key: "faculty", label: "Faculty" }, { key: "attendance", label: "Attendance" }, { key: "settings", label: "Settings" }]} />
      )}

      {tab === "attendance" && <UnitAttendance initialView={params.get("view")} />}
      {tab === "settings" && heads.map((unit) => <UnitSettings key={unit} unit={unit} />)}
      {tab === "faculty" && heads.map((unit) => <UnitFaculty key={unit} office={unit} />)}

      {tab === "requests" && <UnitRequests />}
    </div>
  );
}
