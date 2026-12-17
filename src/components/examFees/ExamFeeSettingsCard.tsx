"use client";

import { useEffect, useState } from "react";
import { Receipt } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/hooks/useToast";
import type { CcavenueSettingsView, College } from "@/types";
import { api, errorText, selectClass } from "./client";

type View = { enabled: boolean; settings: CcavenueSettingsView; secretConfigured: boolean; proxyConfigured: boolean };

// Super Admin > Settings > Exam Fee Payments: switch a college on and set the CCAvenue account exam fees go to.
export function ExamFeeSettingsCard() {
  const [colleges, setColleges] = useState<College[]>([]);
  const [collegeId, setCollegeId] = useState("");
  const [view, setView] = useState<View | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [env, setEnv] = useState<"TEST" | "LIVE">("TEST");
  const [merchantId, setMerchantId] = useState("");
  const [accessCode, setAccessCode] = useState("");
  const [workingKey, setWorkingKey] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<{ colleges: College[] }>("/api/admin/colleges").then((d) => setColleges(d.colleges ?? [])).catch(() => undefined);
  }, []);

  const apply = (v: View) => {
    setView(v); setEnabled(v.enabled); setEnv(v.settings.env); setMerchantId(v.settings.merchantId);
    setAccessCode(v.settings.accessCode); setWorkingKey("");
  };
  useEffect(() => {
    if (!collegeId) return;
    let cancelled = false;
    api<View>(`/api/admin/settings/exam-fee/${collegeId}`)
      .then((v) => { if (!cancelled) apply(v); })
      .catch((e) => toast({ variant: "destructive", title: errorText(e) }));
    return () => { cancelled = true; };
  }, [collegeId]);

  async function save() {
    setSaving(true);
    try {
      apply(await api<View>(`/api/admin/settings/exam-fee/${collegeId}`, "PUT", { enabled, env, merchantId, accessCode, workingKey }));
      toast({ variant: "success", title: "Exam fee settings saved." });
    } catch (e) { toast({ variant: "destructive", title: errorText(e) }); }
    finally { setSaving(false); }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Receipt className="h-5 w-5" />Exam Fee Payments</CardTitle>
        <CardDescription>Switch exam fees on for a college and set the CCAvenue account they are paid into. This account is separate from the college fees account.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="max-w-md space-y-1">
          <Label htmlFor="ef-college">College</Label>
          <select id="ef-college" className={selectClass} value={collegeId} onChange={(e) => { setCollegeId(e.target.value); setView(null); }}>
            <option value="">Select a college</option>
            {colleges.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        {view && (
          <>
            {!view.secretConfigured && <p className="text-sm text-destructive">PAYMENT_CONFIG_SECRET is not set on the server, so a Working Key can&apos;t be saved.</p>}
            {!view.proxyConfigured && <p className="text-sm text-amber-700">No static IP is set up on the server: payments can&apos;t be checked with CCAvenue or refunded from here.</p>}
            <div className="flex items-center gap-3"><Switch id="ef-on" checked={enabled} onCheckedChange={setEnabled} /><Label htmlFor="ef-on">Exam Fees On</Label></div>
            <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
              <div className="space-y-1"><Label htmlFor="ef-env">Mode</Label>
                <select id="ef-env" className={selectClass} value={env} onChange={(e) => setEnv(e.target.value as "TEST" | "LIVE")}><option value="TEST">Test</option><option value="LIVE">Live</option></select></div>
              <div className="space-y-1"><Label htmlFor="ef-mid">Merchant ID</Label><Input id="ef-mid" value={merchantId} onChange={(e) => setMerchantId(e.target.value)} /></div>
              <div className="space-y-1"><Label htmlFor="ef-code">Access Code</Label><Input id="ef-code" value={accessCode} onChange={(e) => setAccessCode(e.target.value)} /></div>
              <div className="space-y-1"><Label htmlFor="ef-key">Working Key</Label>
                <Input id="ef-key" type="password" autoComplete="new-password" value={workingKey} onChange={(e) => setWorkingKey(e.target.value)} placeholder={view.settings.hasWorkingKey ? "Saved - leave blank to keep" : ""} /></div>
            </div>
            <Button onClick={() => void save()} loading={saving}>Save</Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
