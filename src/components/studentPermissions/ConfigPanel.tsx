"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Save, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { loadConfig, saveConfig, type ConfigPayload } from "./api";
import { EmptyState, ListSkeleton, LoadError } from "./statusBadge";
import { getRoute, setLimit, type PermissionRuleSet } from "@/lib/studentPermissions/ruleSetOps";
import type { PermissionConfig } from "@/lib/studentPermissions/types";
import { ProofDue, REQUESTERS, RouteEditor, SpecificFaculty, StageHours } from "./routingParts";
import { PermissionTypesTable } from "./PermissionTypesTable";

// Routing configuration: who approves which request type, per department.
// The Principal edits the college defaults and every department, and decides
// which HODs may edit their own department. A delegated HOD sees only their
// department(s). The server re-checks every edit; this screen only hides what
// the viewer can't change.

const COLLEGE = "__college__";
const SECTIONS = [["routes", "Approval Routes"], ["types", "Permission Types"], ["limits", "Limits"]] as const;
type SectionId = (typeof SECTIONS)[number][0];
const LIMITS = [
  ["maxDays", "Longest Request (Days)"],
  ["advanceNoticeHours", "Preferred Notice (Hours)"],
  ["maxStudentsPerRequest", "Students per Request"],
  ["maxBackdateDays", "Can Start up to (Days Ago)"],
] as const;

interface EditorProps { rs: PermissionRuleSet; onChange: (rs: PermissionRuleSet) => void; data: ConfigPayload; inherited: boolean }

function ApprovalRoutes(props: EditorProps) {
  const usesSpecific = !!props.rs.limits?.delegatedFaculty || REQUESTERS.some((r) => Object.values(props.rs.routes?.[r.type] ?? {}).some((c) => c.includes("DELEGATED_FACULTY")) || getRoute(props.rs, r.type, "*").includes("DELEGATED_FACULTY"));
  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <div>
          <h3 className="text-base font-medium">Default Route</h3>
          <p className="text-xs text-muted-foreground">Used by every permission type without its own route.</p>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {REQUESTERS.map((r) => <RouteEditor key={r.type} {...props} routeKey="*" type={r.type} title={r.label} />)}
        </div>
      </section>
      {usesSpecific && <SpecificFaculty {...props} />}
      <StageHours rs={props.rs} onChange={props.onChange} data={props.data} />
    </div>
  );
}

function Limits({ rs, onChange, data }: EditorProps) {
  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <p className="text-xs text-muted-foreground">Apply to all permission types. An empty field uses the default. A request with less than the preferred notice is marked late, not refused.</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {LIMITS.map(([key, label]) => (
            <div key={key} className="space-y-2">
              <Label htmlFor={`limit-${key}`}>{label}</Label>
              <Input id={`limit-${key}`} type="number" min={0} inputMode="numeric" value={rs.limits?.[key] ?? ""} placeholder={String(data.defaults.limits[key])}
                onChange={(e) => onChange(setLimit(rs, key, e.target.value === "" ? undefined : Math.max(0, Number(e.target.value))))} />
            </div>
          ))}
        </div>
      </section>
      <ProofDue rs={rs} onChange={onChange} routeKey="*" keys={[]} />
    </div>
  );
}

export function ConfigPanel() {
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["student-permission-config"], queryFn: loadConfig });
  const [draft, setDraft] = useState<PermissionConfig | null>(null);
  const [scope, setScope] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [section, setSection] = useState<SectionId>("routes");
  const dirty = !!draft;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const config = draft ?? data?.config;
  const editable = useMemo(() => {
    if (!data) return [] as string[];
    const out: string[] = data.editor.college ? [COLLEGE] : [];
    const depts = data.editor.departments === "ALL" ? data.departments : data.editor.departments;
    return out.concat(depts);
  }, [data]);

  if (isLoading) return <ListSkeleton rows={2} />;
  if (error || !data || !config) return <LoadError message={(error as Error)?.message ?? "Unable to load the configuration"} onRetry={() => void refetch()} />;
  if (editable.length === 0) return <EmptyState icon={ShieldCheck} headline="You do not have access to configure permission routing." hint="Ask the Principal to enable it for your department." />;

  const active = scope && editable.includes(scope) ? scope : editable[0];
  const isCollege = active === COLLEGE;
  const principal = data.editor.college;
  const dept = isCollege ? null : config.departments[active] ?? { hodCanConfigure: false };
  const rs: PermissionRuleSet = isCollege ? config.college : dept?.override ?? {};

  // A department handed to its HOD is theirs to edit: the Principal / VP withdraw the delegation (and save) first.
  const delegated = principal && !isCollege && !!data.config.departments[active]?.hodCanConfigure;
  const update = (fn: (c: PermissionConfig) => PermissionConfig) => setDraft(fn(config));
  const setRuleSet = (next: PermissionRuleSet) =>
    update((c) => (isCollege ? { ...c, college: next } : { ...c, departments: { ...c.departments, [active]: { hodCanConfigure: !!dept?.hodCanConfigure, override: next } } }));

  async function save() {
    if (!draft) return;
    setSaving(true);
    try {
      await saveConfig(draft);
      setDraft(null);
      await qc.invalidateQueries({ queryKey: ["student-permission-config"] });
      toast({ title: "Routing saved." });
    } catch (e) {
      toast({ title: "Unable to save the routing.", description: (e as Error).message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="p-4 flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end">
          <div className="w-full space-y-1 sm:w-auto sm:min-w-56">
            <Label className="text-xs">Configuring</Label>
            <Select value={active} onValueChange={setScope}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {editable.map((s) => <SelectItem key={s} value={s}>{s === COLLEGE ? "College Defaults" : s}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {principal && isCollege && (
            <label className="flex min-h-11 items-center justify-between gap-3 rounded-md border px-3 text-sm sm:min-h-0 sm:justify-start sm:border-0 sm:px-0">
              Permission Requests Enabled
              <Switch checked={config.enabled} onCheckedChange={(v) => update((c) => ({ ...c, enabled: v }))} aria-label="Permission requests enabled" />
            </label>
          )}
          {principal && !isCollege && (
            <label className="flex min-h-11 items-center justify-between gap-3 rounded-md border px-3 text-sm sm:min-h-0 sm:justify-start sm:border-0 sm:px-0">
              <span className="min-w-0 break-words">Let the HOD Configure {active}</span>
              <Switch checked={!!dept?.hodCanConfigure}
                onCheckedChange={(v) => update((c) => ({ ...c, departments: { ...c.departments, [active]: { ...(c.departments[active] ?? {}), hodCanConfigure: v } } }))}
                aria-label="Let the HOD configure this department" />
            </label>
          )}
          {!principal && <Badge variant="secondary" className="w-fit">Delegated by the Principal</Badge>}
          {/* The desktop buttons sit in the bar; on a phone the sticky copy below stays in reach while scrolling. */}
          <div className="hidden gap-2 sm:ml-auto sm:flex">
            <Button variant="outline" onClick={() => setDraft(null)} disabled={!draft || saving}>Discard</Button>
            <Button onClick={save} disabled={!draft || saving}>
              <Save className="h-4 w-4 mr-2" aria-hidden />{saving ? "Saving…" : "Save Changes"}
            </Button>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="space-y-4 p-4">
          <div className="no-scrollbar flex gap-1 overflow-x-auto border-b" role="tablist" aria-label="Routing sections">
            {SECTIONS.map(([id, label]) => (
              <button key={id} type="button" role="tab" id={`routing-tab-${id}`} aria-selected={section === id} aria-controls="routing-panel" onClick={() => setSection(id)}
                className={`-mb-px min-h-10 shrink-0 border-b-2 px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${section === id ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
                {label}
              </button>
            ))}
          </div>
          {delegated && <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">{active} is delegated to its HOD, who manages these rules. To edit them here, switch off &quot;Let the HOD Configure&quot; and save first.</p>}
          <div role="tabpanel" id="routing-panel" aria-labelledby={`routing-tab-${section}`}>
            {section === "types" ? (
              <PermissionTypesTable key={active} rs={rs} onChange={setRuleSet} data={data} inherited={!isCollege} disabled={delegated} />
            ) : (
              <fieldset disabled={delegated} className="disabled:opacity-60">
                {section === "routes"
                  ? <ApprovalRoutes rs={rs} onChange={setRuleSet} data={data} inherited={!isCollege} />
                  : <Limits rs={rs} onChange={setRuleSet} data={data} inherited={!isCollege} />}
              </fieldset>
            )}
          </div>
        </CardContent>
      </Card>
      {draft && (
        <div className="sticky bottom-2 z-10 flex items-center gap-3 rounded-lg border bg-background/95 p-3 backdrop-blur sm:hidden" role="status">
          <p className="min-w-0 flex-1 text-xs text-muted-foreground">You have unsaved changes.</p>
          <Button variant="outline" onClick={() => setDraft(null)} disabled={saving} className="min-h-11">Discard</Button>
          <Button onClick={save} disabled={saving} className="min-h-11">
            <Save className="h-4 w-4 mr-1.5" aria-hidden />{saving ? "Saving…" : "Save Changes"}
          </Button>
        </div>
      )}
    </div>
  );
}
