"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { UnitHeadDashboard } from "@/components/officeUnits/UnitHeadDashboard";
import { UnitWorkLinks } from "@/components/officeUnits/UnitWorkLinks";
import { useAuthStore } from "@/store/authStore";
import { useFacultyDisplayNames } from "@/hooks/useFacultyDisplayNames";
import { ROLE_LABELS } from "@/types";

export default function TAndPDashboard() {
  const user = useAuthStore((s) => s.user);
  const { nameFor } = useFacultyDisplayNames();

  return (
    <div className="space-y-6">
      <UnitHeadDashboard
        fallback={
          <PageHeader
            title={`Hello, ${user ? nameFor("dashboardName", { uid: user.uid }, user.name) : "there"}`}
            description={ROLE_LABELS.T_AND_P}
          />
        }
      />
      <UnitWorkLinks />
      <Card>
        <CardContent className="p-6 text-sm text-muted-foreground">
          Your account was created by the Principal. Access to specific modules is granted by your
          college&apos;s administration as needed.
        </CardContent>
      </Card>
    </div>
  );
}
