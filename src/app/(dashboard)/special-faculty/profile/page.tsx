"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ChangePasswordDialog } from "@/components/shared/ChangePasswordDialog";
import { Loader2, UserCircle } from "lucide-react";

interface ProfileInfo {
  name?: string;
  email?: string;
  role?: string;
  department?: string;
  specialDepartmentName?: string;
  collegeId?: string;
}

export default function SpecialFacultyProfilePage() {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<ProfileInfo | null>(null);

  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d) => setUser(d.user ?? d))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-slate-500">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Loading profile...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">My Profile</h1>
          <p className="text-sm text-slate-600">Special Faculty / Coach account details.</p>
        </div>
        <ChangePasswordDialog />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <UserCircle className="h-5 w-5 text-slate-700" />
            {user?.name || "Special Faculty"}
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <p className="text-xs text-slate-500">Email</p>
            <p className="font-medium">{user?.email || "-"}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Department</p>
            <p className="font-medium">{user?.specialDepartmentName || user?.department || "-"}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Role</p>
            <Badge variant="outline">{user?.role || "SPECIAL_FACULTY"}</Badge>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

