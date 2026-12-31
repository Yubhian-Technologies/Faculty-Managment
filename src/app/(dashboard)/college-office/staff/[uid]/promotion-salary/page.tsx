"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PromotionFields, FinancialFields } from "@/components/faculty/AcademicProfileModuleFields";
import { useCollegeType } from "@/hooks/useCollegeType";
import { normalizeAcademicProfile } from "@/lib/faculty/academicProfileCompat";
import { toast } from "@/hooks/useToast";
import { useGoBack } from "../../../useGoBack";
import type { FacultyProfileFields } from "@/types";

type PromotionSalarySlice = Pick<
  FacultyProfileFields,
  "promotionHistory" | "monthlySalary" | "grossAnnualCTC" | "incrementsAwarded" | "fundingConsultancyRevenueGeneration"
>;

export default function CollegeOfficeStaffPromotionSalaryPage() {
  const router = useRouter();
  const params = useParams<{ uid: string }>();
  const uid = params.uid;
  // College Office is college-scoped, so the session's college is this staff
  // member's - its type picks the designation catalogue.
  const { collegeType } = useCollegeType();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // A record that did not load must not show an empty form: saving it would overwrite the stored history.
  const [loadError, setLoadError] = useState(false);
  const goBack = useGoBack("/college-office/staff");
  const [name, setName] = useState("");
  const [value, setValue] = useState<Partial<PromotionSalarySlice>>({});

  useEffect(() => {
    fetch(`/api/college/users/${uid}/promotion-salary`)
      .then((r) => r.json() as Promise<{ user?: { name?: string; academicProfile?: PromotionSalarySlice } }>)
      .then((data) => {
        if (!data.user) {
          toast({ variant: "destructive", title: "Staff profile not found" });
          router.push("/college-office/staff");
          return;
        }
        setName(data.user.name ?? "");
        // Un-migrated docs still carry legacy key names - lift them so the form
        // (and the PATCH body) only ever holds the current ones.
        setValue(normalizeAcademicProfile(data.user.academicProfile ?? {}));
      })
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
  }, [uid, router]);

  async function handleSave() {
    setSaving(true);
    try {
      const res = await fetch(`/api/college/users/${uid}/promotion-salary`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(value),
      });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: "Promotion and salary details saved." });
      goBack();
    } catch {
      toast({ variant: "destructive", title: "Unable to save the promotion and salary details." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Promotion & Salary"
        description={name}
        backHref="/college-office/staff"
      />

      {loading ? (
        <div className="h-64 rounded-xl border animate-shimmer" aria-busy="true" />
      ) : loadError ? (
        <p className="text-sm text-destructive">Unable to load the promotion and salary details. Reload the page to try again.</p>
      ) : (
        <Card>
          <CardContent className="pt-6 space-y-6">
            <PromotionFields value={value} collegeType={collegeType} onChange={(next) => setValue((v) => ({ ...v, ...next }))} />
            <FinancialFields value={value} onChange={(next) => setValue((v) => ({ ...v, ...next }))} />
            <div className="flex justify-end gap-3 pt-4 border-t">
              <Button variant="outline" onClick={goBack} disabled={saving}>Cancel</Button>
              <Button onClick={handleSave} loading={saving}>Save Changes</Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
