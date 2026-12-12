"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { AvatarUploadField } from "@/components/shared/AvatarUploadField";
import { useAuthStore } from "@/store/authStore";
import { toast } from "@/hooks/useToast";
import { LEVEL_LABELS } from "@/types";
import type { LocationDepartment, FMSUser } from "@/types";

const CREATABLE_ROLES = [
  { value: "LOCATION_STAFF_ADMIN", label: "Location Staff Admin (Head of all Location Depts)" },
  { value: "HR_ADMIN", label: "HR Admin" },
  { value: "ADMIN_OFFICE", label: "Admin Office" },
  { value: "ACCOUNTS", label: "Accounts" },
  { value: "SCHOLARSHIP_CELL", label: "Scholarship Cell (FR / NFR, government fee reimbursement)" },
  { value: "DEPUTY_CHIEF_WARDEN", label: "Deputy Chief Warden (hostel - appoints the wardens)" },
  { value: "VISITOR_PASS_ADMIN", label: "Visitor Pass Admin (gate desk - one per gate, every college here)" },
  { value: "LOCATION_DEPT_HEAD", label: "Department Head" },
] as const;

const SINGLETON_ROLES = ["LOCATION_STAFF_ADMIN", "HR_ADMIN", "ADMIN_OFFICE", "ACCOUNTS", "SCHOLARSHIP_CELL", "DEPUTY_CHIEF_WARDEN"];
// These can cover several departments at once (or all of them) - a
// Dept Head stays single-department (locationDeptId below), since they head
// exactly one and a department can only have one head (deptsTaken below).
const MULTI_DEPT_ROLES = ["LOCATION_STAFF_ADMIN", "HR_ADMIN", "ADMIN_OFFICE", "ACCOUNTS"];

export default function NewLocationUserPage() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  // The login: staff sign in with their email (the sign-in page has no mobile-number login).
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("12345678");
  const [role, setRole] = useState("");
  const [locationDeptId, setLocationDeptId] = useState("");
  // For HR_ADMIN/ADMIN_OFFICE/ACCOUNTS only - see MULTI_DEPT_ROLES above.
  const [locationDeptIds, setLocationDeptIds] = useState<string[]>([]);
  const [allLocationDepts, setAllLocationDepts] = useState(false);
  const [depts, setDepts] = useState<LocationDepartment[]>([]);
  const [existingUsers, setExistingUsers] = useState<FMSUser[]>([]);
  const [saving, setSaving] = useState(false);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [photoUrl, setPhotoUrl] = useState<string | undefined>(undefined);
  const [tempPhotoId] = useState(() => crypto.randomUUID());

  useEffect(() => {
    Promise.all([
      fetch("/api/location/users")
        .then((r) => r.json() as Promise<{ users: FMSUser[] }>)
        .then((d) => setExistingUsers(d.users ?? [])),
      fetch("/api/location/departments")
        .then((r) => r.json() as Promise<{ departments: LocationDepartment[] }>)
        .then((d) => setDepts(d.departments ?? [])),
    ])
      .catch(() => {})
      .finally(() => setLoadingUsers(false));
  }, []);

  // Map role → holder name for already-filled singleton roles
  const filledSingletons = existingUsers.reduce<Record<string, string>>((acc, u) => {
    if (SINGLETON_ROLES.includes(u.role)) acc[u.role] = u.name;
    return acc;
  }, {});

  // Departments that already have a dept head assigned
  const deptsTaken = new Set(
    existingUsers
      .filter((u) => u.role === "LOCATION_DEPT_HEAD" && (u as { locationDeptId?: string }).locationDeptId)
      .map((u) => (u as { locationDeptId?: string }).locationDeptId!)
  );

  const allSingletonsFilled = SINGLETON_ROLES.every((r) => filledSingletons[r]);
  const selectedRoleHolder = role && filledSingletons[role] ? filledSingletons[role] : null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name || !mobile || !role || !email.trim()) return;
    if (SINGLETON_ROLES.includes(role) && filledSingletons[role]) {
      toast({ variant: "destructive", title: "Role already assigned", description: `${filledSingletons[role]} already holds this role.` });
      return;
    }
    setSaving(true);
    try {
       const res = await fetch("/api/location/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name, mobile, email: email.trim().toLowerCase(), password, role,
          locationId: user?.locationId ?? "",
          locationDeptId: role === "LOCATION_DEPT_HEAD" ? locationDeptId : undefined,
          ...(MULTI_DEPT_ROLES.includes(role) ? { locationDeptIds, allLocationDepts } : {}),
          ...(photoUrl ? { profilePhotoUrl: photoUrl } : {}),
        }),
      });
      const json = await res.json() as { uid?: string; error?: string };
      if (!res.ok) {
        toast({ variant: "destructive", title: "Failed", description: json.error });
        return;
      }
      toast({ variant: "success", title: "Staff member created", description: `Sign-in: ${email.trim().toLowerCase()} · default password: ${password}` });
      router.push("/administration/users");
    } catch {
      toast({ variant: "destructive", title: "Network error" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-lg space-y-5">
      <PageHeader title="Add Staff Member" description="Create a staff account at location level." />
      <form onSubmit={handleSubmit} className="space-y-5">
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">Staff Details</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2 pb-3 border-b">
              <Label>Profile Photo</Label>
              <AvatarUploadField name={name || "?"} photoUrl={photoUrl} targetId={tempPhotoId} onUploaded={setPhotoUrl} />
            </div>

            <div className="space-y-2">
              <Label>Full Name <span className="text-destructive">*</span></Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" />
            </div>
            <div className="space-y-2">
              <Label>Email (sign-in) <span className="text-destructive">*</span></Label>
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@college.edu.in" autoComplete="off" />
              <p className="text-xs text-muted-foreground">They sign in with this email address and the password below.</p>
            </div>
            <div className="space-y-2">
              <Label>Mobile Number <span className="text-destructive">*</span></Label>
              <Input type="tel" value={mobile} onChange={(e) => setMobile(e.target.value)} placeholder="10-digit mobile number" maxLength={10} />
            </div>
            <div className="space-y-2">
              <Label>Role <span className="text-destructive">*</span></Label>
              <Select
                value={role}
                onValueChange={(v) => { setRole(v); setLocationDeptId(""); setLocationDeptIds([]); setAllLocationDepts(false); }}
                disabled={loadingUsers}
              >
                <SelectTrigger>
                  <SelectValue placeholder={loadingUsers ? "Loading..." : "Select role..."} />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectLabel className="text-xs uppercase tracking-wide text-muted-foreground">
                      {LEVEL_LABELS[2]}
                    </SelectLabel>
                    {CREATABLE_ROLES.map((r) => {
                      const isFilled = SINGLETON_ROLES.includes(r.value) && !!filledSingletons[r.value];
                      return (
                        <SelectItem key={r.value} value={r.value} disabled={isFilled}>
                          <span className={isFilled ? "text-muted-foreground" : ""}>
                            {r.label}
                            {isFilled && ` - assigned to ${filledSingletons[r.value]}`}
                          </span>
                        </SelectItem>
                      );
                    })}
                  </SelectGroup>
                </SelectContent>
              </Select>
              {selectedRoleHolder && (
                <p className="text-sm text-destructive">
                  This role is already assigned to <strong>{selectedRoleHolder}</strong>. Only one person can hold this role.
                </p>
              )}
              {!loadingUsers && allSingletonsFilled && (
                <p className="text-xs text-muted-foreground">All single-holder roles (HR Admin, Admin Office, Accounts) are filled. You can still add Department Heads.</p>
              )}
            </div>

            {role === "LOCATION_DEPT_HEAD" && (
              <div className="space-y-2">
                <Label>Assign to Department <span className="text-destructive">*</span></Label>
                <Select value={locationDeptId} onValueChange={setLocationDeptId}>
                  <SelectTrigger><SelectValue placeholder="Select department..." /></SelectTrigger>
                  <SelectContent>
                    {depts.map((d) => {
                      const hasDeptHead = deptsTaken.has(d.id);
                      return (
                        <SelectItem key={d.id} value={d.id} disabled={hasDeptHead}>
                          <span className={hasDeptHead ? "text-muted-foreground" : ""}>
                            {d.name}{hasDeptHead && " - head assigned"}
                          </span>
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>
            )}

            {MULTI_DEPT_ROLES.includes(role) && (
              <div className="space-y-2">
                <Label>Departments</Label>
                <p className="text-xs text-muted-foreground">Optional. The departments this staff member covers. Leave all unselected if they are not assigned to a specific department.</p>
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <Checkbox
                    checked={allLocationDepts}
                    onCheckedChange={(checked) => { setAllLocationDepts(!!checked); if (checked) setLocationDeptIds([]); }}
                  />
                  All Departments
                </label>
                {!allLocationDepts && (
                  <div className="space-y-1.5 pl-1">
                    {depts.map((d) => (
                      <label key={d.id} className="flex items-center gap-2 text-sm cursor-pointer">
                        <Checkbox
                          checked={locationDeptIds.includes(d.id)}
                          onCheckedChange={(checked) =>
                            setLocationDeptIds((prev) => (checked ? [...prev, d.id] : prev.filter((id) => id !== d.id)))
                          }
                        />
                        {d.name}
                      </label>
                    ))}
                    {depts.length === 0 && <p className="text-xs text-muted-foreground italic">No departments yet.</p>}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2">
              <Label>Default Password</Label>
              <Input value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
          </CardContent>
        </Card>
        <div className="flex justify-end gap-3">
          <Button type="button" variant="outline" onClick={() => router.back()}>Cancel</Button>
          <Button
            type="submit"
            loading={saving}
            disabled={
              !name || !mobile || !email.trim() || !role ||
              (SINGLETON_ROLES.includes(role) && !!filledSingletons[role]) ||
              (role === "LOCATION_DEPT_HEAD" && !locationDeptId)
            }
          >
            Create Account
          </Button>
        </div>
      </form>
    </div>
  );
}
