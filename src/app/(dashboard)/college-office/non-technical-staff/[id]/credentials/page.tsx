"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Eye, EyeOff, LogIn } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { supportingStaffDisplayName } from "@/lib/supportingStaff/supportingStaffDisplayName";

export default function SupportingStaffCredentialsPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const staffId = params.id;

  const [loading, setLoading] = useState(true);
  const [staffName, setStaffName] = useState("");
  const [email, setEmail] = useState("");
  const [mobileNo, setMobileNo] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch(`/api/college/supporting-staff/${staffId}`)
      .then((r) => r.json() as Promise<{ staff?: Record<string, unknown>; error?: string }>)
      .then((data) => {
        if (!data.staff) {
          toast({ variant: "destructive", title: "Staff record not found" });
          router.push("/college-office/non-technical-staff");
          return;
        }
        const s = data.staff;
        setStaffName(supportingStaffDisplayName({ legalName: s.legalName as string, nameAsPerPan: s.nameAsPerPan as string }));
        // Only the College Email is offered as a sign-in address (a personal email is not the college's to use).
        setEmail((s.collegeEmail as string) ?? "");
        setMobileNo((s.mobileNo as string) ?? "");
        setEmployeeId((s.employeeId as string) ?? "");
      })
      .catch(() => toast({ variant: "destructive", title: "Unable to load staff record" }))
      .finally(() => setLoading(false));
  }, [staffId, router]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!/^[6-9]\d{9}$/.test(mobileNo.trim())) {
      toast({ variant: "destructive", title: "Add a valid Mobile No to this staff record first. It is their sign-in username." });
      return;
    }
    if (password.length < 8) {
      toast({ variant: "destructive", title: "Enter a password of at least 8 characters." });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/college/supporting-staff/${staffId}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const json = await res.json() as { error?: string };
      if (!res.ok) {
        toast({ variant: "destructive", title: json.error ?? "Unable to create login" });
        return;
      }
      toast({ variant: "success", title: `Login created for ${staffName}.` });
      router.push("/college-office/non-technical-staff");
    } catch {
      toast({ variant: "destructive", title: "Unable to create login. Check your connection and try again." });
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="max-w-xl">
        <PageHeader title="Set Login Credentials" description="Loading…" backHref="/college-office/non-technical-staff" />
      </div>
    );
  }

  return (
    <div className="max-w-xl">
      <PageHeader
        title={`Create Login - ${staffName}`}
        description="Create a login for this staff member. They will sign in as Supporting Staff."
        backHref="/college-office/non-technical-staff"
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Login Credentials</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="space-y-2">
              <Label>Sign-in Mobile No</Label>
              <Input value={mobileNo || "Not set"} disabled />
              <p className="text-xs text-muted-foreground">
                They sign in with this Mobile No{employeeId.trim() ? `, or Employee ID ${employeeId.trim()}` : ""}{email.trim() ? ", or the College Email below" : ""}, and the password set here. To change the number, edit the staff record.
              </p>
            </div>
            <div className="space-y-2">
              <Label>College Email (optional)</Label>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@college.edu.in"
              />
              <p className="text-xs text-muted-foreground">Leave blank if they have no College Email. It can&apos;t be added later once the login exists.</p>
            </div>
            <div className="space-y-2">
              <Label>Password *</Label>
              <div className="relative">
                <Input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min 8 characters"
                  className="pr-10"
                />
                <button
                  type="button"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <p className="text-xs text-muted-foreground">Share this password with the staff member so they can sign in.</p>
            </div>

            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end pt-4 border-t">
              <Button type="button" variant="outline" onClick={() => router.back()}>Cancel</Button>
              <Button type="submit" loading={saving}>
                <LogIn className="h-4 w-4 mr-2" />Create Login
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
