"use client";

import { useEffect, useRef, useState } from "react";
import { Info } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/hooks/useToast";
import { formatDate } from "@/lib/utils";
import type { UserRole, NavVisibilitySettings } from "@/types";
import { ROLE_LABELS } from "@/types";
import { getNavItemsForRole, groupNavItemsByModule, getRolesWithNavModules, isPersonalNavItem } from "@/components/layout/navConfig";
import { isSeatRole } from "@/lib/roles/seatRoles";
import { PERMANENT_DELETION_KEY, PERMANENT_DELETION_ROLES } from "@/lib/deletion/visibility";

// ─── Navigation Visibility ──────────────────────────────────────────────────
// Per-college, per-role control over which sidebar modules (and individual
// items within a module, e.g. HOD's "My Work") are visible. Backed by
// colleges/{collegeId}/settings/navVisibility - see
// src/app/api/admin/settings/nav-visibility/route.ts.

// Computed once from NAV_ITEMS - any role with at least one `section`-grouped
// item shows up here automatically, no manual list to keep in sync.
const NAV_VISIBILITY_ROLES: UserRole[] = getRolesWithNavModules();

export function NavVisibilityCard({ collegeId }: { collegeId: string }) {
  const [role, setRole] = useState<UserRole>("HOD");
  const [hiddenModules, setHiddenModules] = useState<string[]>([]);
  const [hiddenItems, setHiddenItems] = useState<string[]>([]);
  const [noDuesCertificate, setNoDuesCertificate] = useState(false);
  const [updatedMeta, setUpdatedMeta] = useState<Pick<NavVisibilitySettings, "updatedAt" | "updatedByName"> | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  const navSettingsAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => { navSettingsAbortRef.current?.abort(); }, []);

  useEffect(() => {
    if (!collegeId) return;
    navSettingsAbortRef.current?.abort();
    const ctrl = new AbortController();
    navSettingsAbortRef.current = ctrl;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsLoading(true);
    fetch(`/api/admin/settings/nav-visibility?collegeId=${encodeURIComponent(collegeId)}`, { signal: ctrl.signal })
      .then((r) => r.json() as Promise<{ settings: NavVisibilitySettings }>)
      .then(({ settings }) => {
        setHiddenModules(settings.hiddenModules?.[role] ?? []);
        setHiddenItems(settings.hiddenItems?.[role] ?? []);
        setNoDuesCertificate(settings.noDuesCertificate === true);
        setUpdatedMeta({ updatedAt: settings.updatedAt, updatedByName: settings.updatedByName });
      })
      .catch((err) => {
        if ((err as Error)?.name === "AbortError") return;
        toast({ variant: "destructive", title: "Unable to load navigation visibility" });
      })
      .finally(() => setIsLoading(false));
  }, [collegeId, role]);

  // A seat (Principal, HOD, ...) is a position held by someone whose own login
  // carries their profile / leave / attendance - those come from that person's
  // primary role, not the seat. So a seat's modules are its position items only;
  // the personal ones are split into their own group below, shown for the rare
  // login whose primary role IS this seat. Primary roles (Faculty, Office, ...)
  // have no seats to separate, so everything stays in one list.
  const roleItems = getNavItemsForRole(role);
  const splitPersonal = isSeatRole(role);
  const modules = groupNavItemsByModule(splitPersonal ? roleItems.filter((i) => !isPersonalNavItem(i)) : roleItems);
  const personalItems = splitPersonal ? roleItems.filter((i) => isPersonalNavItem(i)) : [];

  function toggleModule(moduleName: string, hide: boolean) {
    setHiddenModules((prev) => (hide ? [...prev, moduleName] : prev.filter((m) => m !== moduleName)));
  }

  function toggleItem(href: string, hide: boolean) {
    setHiddenItems((prev) => (hide ? [...prev, href] : prev.filter((h) => h !== href)));
  }

  async function handleSave() {
    setIsSaving(true);
    try {
      const res = await fetch("/api/admin/settings/nav-visibility", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ collegeId, role, hiddenModules, hiddenItems, ...(role === "PANEL_MEMBER" ? { noDuesCertificate } : {}) }),
      });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: "Navigation visibility saved", description: `Applied to ${ROLE_LABELS[role]} at this college.` });
    } catch {
      toast({ variant: "destructive", title: "Unable to save" });
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Navigation Visibility</CardTitle>
        <CardDescription>Hide unfinished modules, or individual items within a module, from a role&apos;s sidebar at this college.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="max-w-sm space-y-2">
          <Label>Role</Label>
          <Select value={role} onValueChange={(v) => setRole(v as UserRole)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {NAV_VISIBILITY_ROLES.map((r) => (
                <SelectItem key={r} value={r}>{ROLE_LABELS[r]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {updatedMeta?.updatedAt && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground rounded-lg border bg-muted/40 px-3 py-2">
            <Info className="h-3.5 w-3.5 shrink-0" />
            Last updated {formatDate(updatedMeta.updatedAt)} by {updatedMeta.updatedByName ?? "Super Admin"}
          </div>
        )}

        {isLoading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => <div key={i} className="h-16 bg-muted animate-pulse rounded-lg" />)}
          </div>
        ) : modules.length === 0 ? (
          <p className="text-sm text-muted-foreground py-4 text-center">
            {ROLE_LABELS[role]} has no grouped modules to configure.
          </p>
        ) : (
          <div className="space-y-4">
            {modules.map((mod) => {
              const moduleHidden = hiddenModules.includes(mod.name);
              return (
                <div key={mod.name} className="rounded-lg border p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold">{mod.name}</span>
                    <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                      <Checkbox
                        checked={moduleHidden}
                        onCheckedChange={(checked) => toggleModule(mod.name, checked === true)}
                      />
                      Hide entire module
                    </label>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {mod.items.map((item) => (
                      <label
                        key={item.href}
                        className={`flex items-center gap-2 text-sm px-2 py-1.5 rounded-md ${moduleHidden ? "opacity-50" : "cursor-pointer hover:bg-muted/50"}`}
                      >
                        <Checkbox
                          disabled={moduleHidden}
                          checked={moduleHidden || hiddenItems.includes(item.href)}
                          onCheckedChange={(checked) => toggleItem(item.href, checked === true)}
                        />
                        {item.label}
                        <code className="text-[10px] text-muted-foreground ml-auto">{item.href}</code>
                      </label>
                    ))}
                    {role === "PANEL_MEMBER" && mod.name === "Personal" && (
                      // Not a menu page: the download button on a faculty member's profile. Ticked = hidden, as above.
                      <label className="flex items-center gap-2 text-sm px-2 py-1.5 rounded-md cursor-pointer hover:bg-muted/50">
                        <Checkbox
                          checked={!noDuesCertificate}
                          onCheckedChange={(checked) => setNoDuesCertificate(checked !== true)}
                        />
                        No Dues Certificate
                      </label>
                    )}
                  </div>
                </div>
              );
            })}
            {PERMANENT_DELETION_ROLES.includes(role) && (
              // Not a menu page: the danger zone below the Students, Faculty and Supporting Staff lists.
              <div className="rounded-lg border p-4 space-y-3">
                <span className="text-sm font-semibold">Features</span>
                <label className="flex items-center gap-2 text-sm px-2 py-1.5 rounded-md cursor-pointer hover:bg-muted/50">
                  <Checkbox
                    checked={hiddenItems.includes(PERMANENT_DELETION_KEY)}
                    onCheckedChange={(checked) => toggleItem(PERMANENT_DELETION_KEY, checked === true)}
                  />
                  Permanent Deletion
                </label>
              </div>
            )}
            {personalItems.length > 0 && (
              <div className="rounded-lg border border-dashed p-4 space-y-3">
                <div>
                  <span className="text-sm font-semibold">Personal items</span>
                  <p className="text-xs text-muted-foreground">
                    Profile, leave and attendance belong to the person&apos;s own login (Faculty, Office, ...), not to the {ROLE_LABELS[role]} seat.
                    These apply only to an account whose own role is {ROLE_LABELS[role]}.
                  </p>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {personalItems.map((item) => (
                    <label key={item.href} className="flex items-center gap-2 text-sm px-2 py-1.5 rounded-md cursor-pointer hover:bg-muted/50">
                      <Checkbox
                        checked={hiddenItems.includes(item.href)}
                        onCheckedChange={(checked) => toggleItem(item.href, checked === true)}
                      />
                      {item.label}
                      <code className="text-[10px] text-muted-foreground ml-auto">{item.href}</code>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end pt-2">
          <Button onClick={handleSave} loading={isSaving} disabled={isLoading}>
            Save Navigation Visibility
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
