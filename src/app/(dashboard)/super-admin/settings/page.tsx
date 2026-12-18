"use client";

import { useState } from "react";
import Link from "next/link";
import { KeyRound } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { EmailAuthProvider, reauthenticateWithCredential, updatePassword } from "firebase/auth";
import { auth } from "@/lib/firebase/client";

// Super Admin > Settings: only what applies to the whole group. Everything that belongs to one college (faculty norms,
// payments, WhatsApp, navigation) is on that college's page: Super Admin > Colleges > <college>.
export default function SuperAdminSettingsPage() {
  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Settings" description="Settings that apply to the whole group." />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">College Settings</CardTitle>
          <CardDescription>
            Faculty norms, payment accounts, WhatsApp templates, navigation visibility and dashboards are now on each college&apos;s own page.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button asChild><Link href="/super-admin/colleges">Open Colleges</Link></Button>
          <Button asChild variant="outline"><Link href="/super-admin/leave-policy">Leave Policy (all colleges)</Link></Button>
        </CardContent>
      </Card>

      <SuperAdminChangePasswordCard />
    </div>
  );
}

// ─── Change Password (Super Admin self-service, moved from /super-admin/profile) ─

const FIREBASE_CHANGE_PW_ERRORS: Record<string, string> = {
  "auth/wrong-password": "Current password is incorrect.",
  "auth/invalid-credential": "Current password is incorrect.",
  "auth/weak-password": "New password is too weak - use at least 8 characters.",
  "auth/requires-recent-login": "Log out and log back in, then try again.",
  "auth/too-many-requests": "Too many attempts. Try again later.",
  "auth/network-request-failed": "Network error. Check your connection.",
};

function SuperAdminChangePasswordCard() {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isChanging, setIsChanging] = useState(false);

  async function handleChangePassword() {
    if (!currentPassword || !newPassword || !confirmPassword) {
      toast({ variant: "destructive", title: "All fields are required" });
      return;
    }
    if (newPassword.length < 8) {
      toast({ variant: "destructive", title: "New password must be at least 8 characters" });
      return;
    }
    if (newPassword !== confirmPassword) {
      toast({ variant: "destructive", title: "Passwords do not match" });
      return;
    }
    if (newPassword === currentPassword) {
      toast({ variant: "destructive", title: "New password must be different from current password" });
      return;
    }
    const currentUser = auth.currentUser;
    if (!currentUser?.email) {
      toast({ variant: "destructive", title: "No active session", description: "Log in again." });
      return;
    }
    setIsChanging(true);
    try {
      const credential = EmailAuthProvider.credential(currentUser.email, currentPassword);
      await reauthenticateWithCredential(currentUser, credential);
      await updatePassword(currentUser, newPassword);
      toast({ variant: "success", title: "Password changed" });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err: unknown) {
      const code = (err as { code?: string }).code ?? "";
      toast({
        variant: "destructive",
        title: "Unable to change password",
        description: FIREBASE_CHANGE_PW_ERRORS[code] ?? "Try again.",
      });
    } finally {
      setIsChanging(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2">
          <KeyRound className="h-4 w-4" />
          Change Password
        </CardTitle>
        <CardDescription>Update your Super Admin password.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="sa-current-password">Current Password *</Label>
          <Input
            id="sa-current-password"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Enter current password"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="sa-new-password">New Password *</Label>
          <Input
            id="sa-new-password"
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Min 8 characters"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="sa-confirm-password">Confirm New Password *</Label>
          <Input
            id="sa-confirm-password"
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Confirm new password"
          />
        </div>
        <div className="flex justify-end">
          <Button onClick={handleChangePassword} loading={isChanging}>
            Change Password
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
