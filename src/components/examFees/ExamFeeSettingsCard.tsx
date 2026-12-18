"use client";

import { useEffect, useState } from "react";
import { Receipt } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { CcavenueCard, PaymentsList } from "@/components/payments/AccountsPayments";
import type { College } from "@/types";
import { api, selectClass } from "./client";

// Super Admin > Settings > Exam Fee Payments: pick a college, switch exam fees on, set the CCAvenue account exam fees
// are paid into (separate from the college fees account, same form as Accounts > Payments), and see its exam payments.
export function ExamFeeSettingsCard() {
  const [colleges, setColleges] = useState<College[]>([]);
  const [collegeId, setCollegeId] = useState("");
  const [proxyConfigured, setProxyConfigured] = useState(false);

  useEffect(() => {
    api<{ colleges: College[] }>("/api/admin/colleges").then((d) => setColleges(d.colleges ?? [])).catch(() => undefined);
  }, []);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Receipt className="h-5 w-5" />Exam Fee Payments</CardTitle>
        <CardDescription>Switch exam fees on for a college and set the CCAvenue account they are paid into. This account is separate from the college fees account.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="max-w-md space-y-1">
          <Label htmlFor="ef-college">College</Label>
          <select id="ef-college" className={selectClass} value={collegeId} onChange={(e) => setCollegeId(e.target.value)}>
            <option value="">Select a college</option>
            {colleges.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        {collegeId && (
          <>
            <CcavenueCard key={`s-${collegeId}`} collegeId={collegeId} mode="EXAM" onProxy={setProxyConfigured} />
            <PaymentsList key={`p-${collegeId}`} collegeId={collegeId} proxyConfigured={proxyConfigured} kind="EXAM" />
          </>
        )}
      </CardContent>
    </Card>
  );
}
