"use client";

import { ArrowDown, ArrowUp, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PersonSearchSelect } from "@/components/shared/PersonSearchSelect";
import type { ConfigPayload } from "./api";
import { chainMembers, stageOptions } from "@/lib/approvals/stages";
import { addAlternative, addStage, getRoute, moveStage, removeAlternative, removeStage, setLimit, setProofDueForType, setRoute, setStageHours, type PermissionRuleSet } from "@/lib/studentPermissions/ruleSetOps";
import { DEFAULT_PROOF_DUE, type PermissionStage, type ProofDueRule } from "@/lib/studentPermissions/types";
import { resolveProofDue } from "@/lib/studentPermissions/rules";

// The pieces of the Routing screen: one route as a numbered list, the response hours per approver, the Specific
// Faculty picker and the proof deadline.

export type RequesterType = "STUDENT" | "FACULTY";
export const REQUESTERS: { type: RequesterType; label: string }[] = [
  { type: "STUDENT", label: "Raised by the Student" },
  { type: "FACULTY", label: "Raised by Faculty for Students" },
];

interface EditorProps {
  rs: PermissionRuleSet;
  onChange: (rs: PermissionRuleSet) => void;
  data: ConfigPayload;
  /** True for a department: empty values come from the college rules. */
  inherited: boolean;
}

const ICON_BUTTON = "h-10 w-10 shrink-0 sm:h-8 sm:w-8";

/** One requester type's approvers, in order: one step per row, with any one of a row's approvers deciding it. */
export function RouteEditor({ rs, onChange, data, inherited, routeKey, type, title }: EditorProps & { routeKey: string; type: RequesterType; title: string }) {
  const chain = getRoute(rs, type, routeKey);
  const used = chainMembers(chain);
  const free = data.stages[type].filter((s) => !used.includes(s));
  const label = (approver: string) => data.stageLabels[approver as PermissionStage] ?? approver;
  const stepName = (step: string) => stageOptions(step).map(label).join(" or ");
  const save = (next: string[]) => onChange(setRoute(rs, type, routeKey, next));
  const fallback = routeKey !== "*" ? "Uses the default route."
    : inherited ? "Uses the college route."
      : `Built-in route: ${data.defaults.route[type].map(label).join(", then ")}.`;

  return (
    <section className="min-w-0 space-y-2" aria-label={title}>
      <h4 className="text-sm font-medium">{title}</h4>
      {chain.length === 0 ? (
        <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">{fallback}</p>
      ) : (
        <ol className="divide-y rounded-md border">
          {chain.map((step, i) => (
            <li key={step} className="space-y-1 py-1 pl-3 pr-1">
              <div className="flex items-center gap-2">
                <span className="w-4 shrink-0 text-xs tabular-nums text-muted-foreground">{i + 1}</span>
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  {stageOptions(step).map((approver, n) => (
                    <span key={approver} className="flex min-w-0 items-center gap-2 text-sm">
                      {n > 0 && <span className="text-xs text-muted-foreground">or</span>}
                      <span className="flex min-w-0 items-center gap-1 rounded-md border pl-2">
                        <span className="break-words">{label(approver)}</span>
                        <Button type="button" variant="ghost" size="icon" className={ICON_BUTTON} aria-label={`Remove ${label(approver)}`} onClick={() => save(removeAlternative(chain, i, approver))}><X className="h-4 w-4" aria-hidden /></Button>
                      </span>
                    </span>
                  ))}
                </div>
                <Button type="button" variant="ghost" size="icon" className={ICON_BUTTON} disabled={i === 0} aria-label={`Move ${stepName(step)} up`} onClick={() => save(moveStage(chain, i, -1))}><ArrowUp className="h-4 w-4" aria-hidden /></Button>
                <Button type="button" variant="ghost" size="icon" className={ICON_BUTTON} disabled={i === chain.length - 1} aria-label={`Move ${stepName(step)} down`} onClick={() => save(moveStage(chain, i, 1))}><ArrowDown className="h-4 w-4" aria-hidden /></Button>
                <Button type="button" variant="ghost" size="icon" className={ICON_BUTTON} aria-label={`Remove step ${i + 1}`} onClick={() => save(removeStage(chain, step))}><Trash2 className="h-4 w-4" aria-hidden /></Button>
              </div>
              {free.length > 0 && (
                <Select value="" onValueChange={(v) => save(addAlternative(chain, i, v))}>
                  <SelectTrigger aria-label={`Add another approver to step ${i + 1}, ${title}`} className="ml-6 h-8 w-auto gap-2 border-0 px-2 text-xs text-primary">
                    <SelectValue placeholder="Or Another Approver" />
                  </SelectTrigger>
                  <SelectContent>{free.map((s) => <SelectItem key={s} value={s}>{label(s)}</SelectItem>)}</SelectContent>
                </Select>
              )}
            </li>
          ))}
        </ol>
      )}
      {free.length > 0 && (
        <Select value="" onValueChange={(v) => save(addStage(chain, v))}>
          <SelectTrigger aria-label={`Add approver, ${title}`} className="w-full sm:w-56">
            <span className="flex items-center gap-2"><Plus className="h-4 w-4" aria-hidden /><SelectValue placeholder={chain.length ? "Add Next Step" : "Add Approver"} /></span>
          </SelectTrigger>
          <SelectContent>{free.map((s) => <SelectItem key={s} value={s}>{label(s)}</SelectItem>)}</SelectContent>
        </Select>
      )}
      {chain.length > 0 && <p className="text-xs text-muted-foreground">Any one approver of a step can decide it.</p>}
    </section>
  );
}

/** Every approver level any route of these rules uses (the built-in routes where none is set). */
export function stagesInUse(rs: PermissionRuleSet, data: ConfigPayload): PermissionStage[] {
  const used = new Set<string>(Object.keys(rs.limits?.stageHours ?? {}));
  for (const { type } of REQUESTERS) {
    const own = Object.values(rs.routes?.[type] ?? {});
    for (const stage of chainMembers((rs.routes?.[type]?.["*"] ? own : [...own, data.defaults.route[type]]).flat())) used.add(stage);
  }
  return data.stages.STUDENT.filter((s) => used.has(s));
}

/** Hours to respond are kept per approver, not per permission type: they are edited once, here. */
export function StageHours({ rs, onChange, data }: Omit<EditorProps, "inherited">) {
  const stages = stagesInUse(rs, data);
  if (stages.length === 0) return null;
  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-base font-medium">Time to Respond</h3>
        <p className="text-xs text-muted-foreground">Applies to all permission types and both kinds of requesters. After the specified number of hours, the request moves to the next approver. The request remains with the last approver.</p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {stages.map((stage) => (
          <div key={stage} className="space-y-2">
            <Label htmlFor={`hours-${stage}`}>{data.stageLabels[stage]} (Hours)</Label>
            <Input id={`hours-${stage}`} type="number" min={1} max={720} inputMode="numeric" placeholder="No limit"
              value={rs.limits?.stageHours?.[stage] ?? ""}
              onChange={(e) => onChange(setStageHours(rs, stage, e.target.value === "" ? undefined : Number(e.target.value)))} />
          </div>
        ))}
      </div>
    </section>
  );
}

/** Who answers the "Specific Faculty" level. */
export function SpecificFaculty({ rs, onChange, data, inherited }: EditorProps) {
  const chosen = rs.limits?.delegatedFaculty;
  return (
    <div className="max-w-md space-y-2">
      <Label>Specific Faculty</Label>
      <PersonSearchSelect
        value={chosen?.uid ?? "none"}
        selectedLabel={chosen?.name}
        leading={[{ value: "none", label: inherited ? "Use the college choice" : "Nobody selected" }]}
        options={(data.faculty ?? []).map((f) => ({ value: f.uid, label: f.name, hint: f.department }))}
        onValueChange={(v) => { const f = data.faculty?.find((x) => x.uid === v); onChange(setLimit(rs, "delegatedFaculty", f ? { uid: f.uid, name: f.name } : undefined)); }}
      />
      <p className="text-xs text-muted-foreground">Answers the Specific Faculty level. With nobody selected, that level is skipped.</p>
    </div>
  );
}

/** Proof deadline and reminders: "*" is the general rule, otherwise one permission type's own. */
export function ProofDue({ rs, onChange, routeKey, keys }: { rs: PermissionRuleSet; onChange: (rs: PermissionRuleSet) => void; routeKey: string; keys: string[] }) {
  const own: ProofDueRule | undefined = routeKey === "*" ? rs.limits?.proofDue : rs.limits?.proofDueByType?.[routeKey];
  const shown = own ?? (routeKey === "*" ? DEFAULT_PROOF_DUE : resolveProofDue([rs.limits], keys));
  const id = `proof-due-${routeKey}`;
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Proof Due (Days After the Permission Ends)</Label>
      <div className="flex flex-wrap items-center gap-4">
        <Input id={id} type="number" min={0} max={90} inputMode="numeric" className="w-24" value={own?.days ?? ""} placeholder={String(shown.days)}
          onChange={(e) => onChange(setProofDueForType(rs, routeKey, e.target.value === "" ? undefined : { days: Math.min(90, Math.max(0, Number(e.target.value))), remind: shown.remind }))} />
        <label className="flex min-h-10 items-center gap-2 text-sm">
          <Switch checked={shown.remind} aria-label="Send reminders" onCheckedChange={(v) => onChange(setProofDueForType(rs, routeKey, { days: shown.days, remind: v }))} />
          Send Reminders
        </label>
        {own && <Button type="button" variant="ghost" size="sm" onClick={() => onChange(setProofDueForType(rs, routeKey, undefined))}>Use Inherited</Button>}
      </div>
      <p className="text-xs text-muted-foreground">0 means no deadline. The student is reminded 2 days before, on the day and after it. The HOD is told once it passes. Nothing is rejected automatically.</p>
    </div>
  );
}
