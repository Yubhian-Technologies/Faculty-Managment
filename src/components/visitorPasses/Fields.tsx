"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Minus, Plus } from "lucide-react";
import { COMING_VIA_LABEL, VISITOR_COMING_VIA, hasOwnVehicle, type VisitorComingVia } from "@/types/visitorPass";
import { vpApi } from "./client";

// Form parts shared by the staff Apply form and the gate's walk-in form.

export interface VisitorValue { name: string; about: string; purpose: string; mobile: string; comingVia: VisitorComingVia; vehicle: string; accompanying: number }
export const emptyVisitor: VisitorValue = { name: "", about: "", purpose: "", mobile: "", comingVia: "WALK", vehicle: "", accompanying: 0 };

/** The visitor's details: name, about, reason, mobile, how they come (+ vehicle no for their own 2- / 4-wheeler),
 *  accompanying visitors. */
export function VisitorFields({ value, onChange }: { value: VisitorValue; onChange: (v: VisitorValue) => void }) {
  const set = (k: "name" | "about" | "purpose" | "mobile" | "vehicle") => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange({ ...value, [k]: e.target.value });
  const step = (d: number) => onChange({ ...value, accompanying: Math.min(49, Math.max(0, value.accompanying + d)) });
  return (
    <div className="space-y-3">
      <div className="space-y-1.5"><Label htmlFor="v-name">Visitor Name</Label><Input id="v-name" value={value.name} onChange={set("name")} maxLength={80} /></div>
      <div className="space-y-1.5"><Label htmlFor="v-about">About the Visitor (Optional)</Label>
        <Textarea id="v-about" rows={2} value={value.about} onChange={set("about")} maxLength={300} placeholder="Who they are, e.g. parent of a student, vendor, guest lecturer" /></div>
      <div className="space-y-1.5"><Label htmlFor="v-purpose">Reason of Visit</Label>
        <Textarea id="v-purpose" rows={2} value={value.purpose} onChange={set("purpose")} maxLength={300} /></div>
      <div className="space-y-1.5"><Label htmlFor="v-mobile">Visitor Mobile No</Label><Input id="v-mobile" inputMode="tel" value={value.mobile} onChange={set("mobile")} maxLength={14} placeholder="10-digit mobile" /></div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5"><Label htmlFor="v-via">Coming Via</Label>
          <select id="v-via" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={value.comingVia}
            onChange={(e) => onChange({ ...value, comingVia: e.target.value as VisitorComingVia, vehicle: hasOwnVehicle(e.target.value as VisitorComingVia) ? value.vehicle : "" })}>
            {VISITOR_COMING_VIA.map((v) => <option key={v} value={v}>{COMING_VIA_LABEL[v]}</option>)}
          </select></div>
        {hasOwnVehicle(value.comingVia) && (
          <div className="space-y-1.5"><Label htmlFor="v-vehicle">Vehicle No (Optional)</Label><Input id="v-vehicle" value={value.vehicle} onChange={set("vehicle")} maxLength={20} placeholder="e.g. AP 39 AB 1234" /></div>
        )}
      </div>
      <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
        <span className="text-sm font-medium">Accompanying Visitors</span>
        <span className="flex items-center gap-3">
          <Button type="button" size="icon" variant="outline" className="h-8 w-8" onClick={() => step(-1)} disabled={value.accompanying === 0} aria-label="One less"><Minus className="h-4 w-4" /></Button>
          <span className="w-6 text-center text-sm font-semibold tabular-nums" aria-live="polite">{value.accompanying}</span>
          <Button type="button" size="icon" variant="outline" className="h-8 w-8" onClick={() => step(1)} disabled={value.accompanying >= 49} aria-label="One more"><Plus className="h-4 w-4" /></Button>
        </span>
      </div>
    </div>
  );
}

export const visitorBody = (v: VisitorValue) => ({
  name: v.name, about: v.about, purpose: v.purpose, mobile: v.mobile, comingVia: v.comingVia,
  vehicle: hasOwnVehicle(v.comingVia) ? v.vehicle : "", accompanying: v.accompanying,
});

interface HostOptions { people: { uid: string; name: string; role: string; department: string | null }[]; departments: string[]; offices: { role: string; label: string }[] }
export type HostValue = { kind: "PERSON"; uid: string } | { kind: "OFFICE"; role: string; department?: string } | null;

/** Who the visitor meets: a staff member (searched by name) or an office (an HOD: of a department). */
export function HostPicker({ value, onChange, allowOffice = true, collegeId }: { value: HostValue; onChange: (h: HostValue) => void; allowOffice?: boolean; collegeId?: string }) {
  const q = useQuery({ queryKey: ["visitor-hosts", collegeId ?? ""], queryFn: () => vpApi<HostOptions>(`/api/college/visitor-passes/hosts${collegeId ? `?collegeId=${encodeURIComponent(collegeId)}` : ""}`), staleTime: 300_000 });
  const [mode, setMode] = useState<"PERSON" | "OFFICE">(value?.kind ?? "PERSON");
  const [search, setSearch] = useState("");
  const people = useMemo(() => {
    const t = search.trim().toLowerCase();
    const all = q.data?.people ?? [];
    return (t ? all.filter((p) => p.name.toLowerCase().includes(t) || (p.department ?? "").toLowerCase().includes(t)) : all).slice(0, 30);
  }, [q.data, search]);
  const picked = value?.kind === "PERSON" ? q.data?.people.find((p) => p.uid === value.uid) : null;
  return (
    <div className="space-y-2">
      {allowOffice && (
        <div className="flex flex-wrap gap-2">
          {(["PERSON", "OFFICE"] as const).map((m) => (
            <button key={m} type="button" onClick={() => { setMode(m); onChange(null); }}
              className={`rounded-full border px-3 py-1 text-xs font-medium ${mode === m ? "border-foreground bg-foreground text-background" : "bg-card"}`}>{m === "PERSON" ? "A Person" : "An Office"}</button>
          ))}
        </div>
      )}
      {mode === "PERSON" ? (
        <div className="space-y-2">
          {picked ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
              <span className="min-w-0 break-words"><span className="font-medium">{picked.name}</span> <span className="text-muted-foreground">{picked.role}{picked.department ? ` - ${picked.department}` : ""}</span></span>
              <button type="button" className="text-xs text-primary underline" onClick={() => onChange(null)}>Change</button>
            </div>
          ) : (
            <>
              <Input placeholder={q.isLoading ? "Loading staff..." : "Search by name or department"} value={search} onChange={(e) => setSearch(e.target.value)} />
              {search.trim() && (
                <ul className="max-h-56 divide-y overflow-y-auto rounded-md border text-sm">
                  {people.length === 0 ? <li className="px-3 py-2 text-muted-foreground">No staff member matches.</li> : people.map((p) => (
                    <li key={p.uid}><button type="button" className="w-full px-3 py-2 text-left hover:bg-muted" onClick={() => { onChange({ kind: "PERSON", uid: p.uid }); setSearch(""); }}>
                      <span className="font-medium">{p.name}</span> <span className="text-xs text-muted-foreground">{p.role}{p.department ? ` - ${p.department}` : ""}</span>
                    </button></li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <select aria-label="Office" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={value?.kind === "OFFICE" ? value.role : ""}
            onChange={(e) => onChange(e.target.value ? { kind: "OFFICE", role: e.target.value } : null)}>
            <option value="">Select the office</option>
            {(q.data?.offices ?? []).map((o) => <option key={o.role} value={o.role}>{o.label}</option>)}
          </select>
          {value?.kind === "OFFICE" && value.role === "HOD" && (
            <select aria-label="Department" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={value.department ?? ""}
              onChange={(e) => onChange({ kind: "OFFICE", role: "HOD", department: e.target.value })}>
              <option value="">Select the department</option>
              {(q.data?.departments ?? []).map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          )}
        </div>
      )}
    </div>
  );
}
