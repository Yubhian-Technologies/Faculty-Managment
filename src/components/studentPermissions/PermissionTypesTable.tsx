"use client";

import { Fragment, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import type { ConfigPayload } from "./api";
import { chainMembers } from "@/lib/approvals/stages";
import { getRoute, isDisabled, setProofForType, setProofLaterForType, setRequestersForType, setTypeDisabled, type PermissionRuleSet } from "@/lib/studentPermissions/ruleSetOps";
import { resolveProofLater, resolveProofRequired } from "@/lib/studentPermissions/rules";
import { REQUESTER_ROLE_LABELS } from "@/lib/studentPermissions/roles";
import { ProofDue, REQUESTERS, RouteEditor, SpecificFaculty } from "./routingParts";

// Every permission type on one list, with what differs about it. A row opens to edit that type.

interface TypeRow { id: string; label: string; keys: string[]; group: boolean }

interface Props {
  rs: PermissionRuleSet;
  onChange: (rs: PermissionRuleSet) => void;
  data: ConfigPayload;
  inherited: boolean;
  /** Locked (delegated to the HOD): rows still open, nothing can be changed. */
  disabled: boolean;
}

const typeRows = (data: ConfigPayload): TypeRow[] => data.groups.flatMap((g) => [
  { id: g.id, label: `All ${g.label}`, keys: [g.id], group: true },
  ...g.items.map((i) => ({ id: i.id, label: i.label, keys: [i.id, g.id], group: false })),
]);

const COLUMNS = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 sm:grid-cols-[minmax(0,1fr)_5rem_9rem_6rem_1rem]";

const proofText = (rs: PermissionRuleSet, keys: string[]) =>
  resolveProofLater([rs.limits], keys) ? "After Event" : resolveProofRequired([rs.limits], keys) ? "Before Event" : "Not Required";

const hasOwnRoute = (rs: PermissionRuleSet, id: string) => REQUESTERS.some((r) => getRoute(rs, r.type, id).length > 0);

export function PermissionTypesTable({ rs, onChange, data, inherited, disabled }: Props) {
  const [open, setOpen] = useState<string | null>(null);

  return (
    <div className="overflow-hidden rounded-md border">
      <div className={`${COLUMNS} hidden bg-muted px-3 py-2 text-xs text-muted-foreground sm:grid`} aria-hidden>
        <span>Permission Type</span><span>Status</span><span>Proof</span><span>Route</span><span />
      </div>
      <ul className="divide-y">
        {typeRows(data).map((row) => {
          const expanded = open === row.id;
          const off = isDisabled(rs, row.id);
          return (
            <Fragment key={row.id}>
              <li>
                <button type="button" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : row.id)}
                  className={`${COLUMNS} min-h-11 w-full px-3 py-2 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring`}>
                  <span className={`min-w-0 break-words ${row.group ? "font-medium" : "pl-4"}`}>{row.label}</span>
                  <span><Badge variant={off ? "secondary" : "outline"}>{off ? "Off" : "On"}</Badge></span>
                  <span className="text-xs text-muted-foreground">{proofText(rs, row.keys)}</span>
                  <span className={`text-xs ${hasOwnRoute(rs, row.id) ? "font-medium text-primary" : "text-muted-foreground"}`}>{hasOwnRoute(rs, row.id) ? "Custom" : "Default"}</span>
                  <ChevronDown className={`hidden h-4 w-4 text-muted-foreground sm:block ${expanded ? "rotate-180" : ""}`} aria-hidden />
                </button>
              </li>
              {expanded && (
                <li className="bg-muted/50 p-3">
                  <fieldset disabled={disabled} className="space-y-4 rounded-md border bg-card p-4 disabled:opacity-60">
                    <TypeEditor row={row} rs={rs} onChange={onChange} data={data} inherited={inherited} />
                  </fieldset>
                </li>
              )}
            </Fragment>
          );
        })}
      </ul>
    </div>
  );
}

function TypeEditor({ row, rs, onChange, data, inherited }: { row: TypeRow } & Omit<Props, "disabled">) {
  const allowed = row.keys.map((k) => rs.limits?.requestersByType?.[k]).find((r) => r?.length) ?? [];
  const proofLater = resolveProofLater([rs.limits], row.keys);
  // Only the requester types that may raise this permission need a route.
  const requesters = REQUESTERS.filter((r) => allowed.length === 0 || allowed.some((a) => (a === "STUDENT") === (r.type === "STUDENT")));
  const usesSpecific = requesters.some((r) => chainMembers(getRoute(rs, r.type, row.id)).includes("DELEGATED_FACULTY"));
  const toggle = (label: string, checked: boolean, set: (v: boolean) => void) => (
    <label className="flex min-h-10 items-center gap-2 text-sm">
      <Switch checked={checked} onCheckedChange={set} aria-label={label} />
      {label}
    </label>
  );

  return (
    <>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        {toggle("Enabled", !isDisabled(rs, row.id), (on) => onChange(setTypeDisabled(rs, row.id, !on)))}
        {toggle("Proof Required", resolveProofRequired([rs.limits], row.keys), (v) => onChange(setProofForType(rs, row.id, v)))}
        {toggle("Proof After Event", proofLater, (v) => onChange(setProofLaterForType(rs, row.id, v)))}
      </div>
      {proofLater && <ProofDue rs={rs} onChange={onChange} routeKey={row.id} keys={row.keys} />}
      <div className="space-y-2 border-t pt-4">
        <p className="text-sm font-medium">Who Can Request</p>
        <p className="text-xs text-muted-foreground">With none ticked, anyone can.</p>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {Object.entries(REQUESTER_ROLE_LABELS).map(([role, label]) => (
            <label key={role} className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
              <Checkbox checked={allowed.includes(role)}
                onCheckedChange={(on) => onChange(setRequestersForType(rs, row.id, on === true ? [...allowed, role] : allowed.filter((r) => r !== role)))} />
              {label}
            </label>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 border-t pt-4 sm:grid-cols-2">
        {requesters.map((r) => <RouteEditor key={r.type} rs={rs} onChange={onChange} data={data} inherited={inherited} routeKey={row.id} type={r.type} title={r.label} />)}
      </div>
      {usesSpecific && <SpecificFaculty rs={rs} onChange={onChange} data={data} inherited={inherited} />}
    </>
  );
}
