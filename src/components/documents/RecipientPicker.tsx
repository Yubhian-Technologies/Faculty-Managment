"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Briefcase, Check, ChevronDown, ChevronUp, GraduationCap, Search, ShieldCheck, UserPlus, Users, X } from "lucide-react";
import { COLLEGE_LEVEL_ROLES, DEPARTMENT_ROLES, joinedFlags, normalizeRecipients, recipientLines } from "@/lib/officialDocuments/rules";
import type { FacultyKind, RecipientLayout, RecipientSpec, ResidenceFilter, SupportingCategoryFilter } from "@/types/officialDocument";
import type { DocumentOptions } from "./client";

type Opt = { value: string; label: string };
const asOptions = (xs: string[]): Opt[] => xs.map((x) => ({ value: x, label: x }));

/** Each audience group has its own colour so the four are told apart at a glance (full class names so Tailwind keeps them). */
const ACCENTS = {
  violet: { icon: "bg-violet-100 text-violet-700", bar: "bg-violet-500", chipOn: "border-violet-400 bg-violet-50 text-violet-800 ring-1 ring-violet-300", tick: "bg-violet-600 text-white", pill: "bg-violet-100 text-violet-700", seg: "text-violet-700", link: "text-violet-700", focus: "focus:ring-violet-300", btn: "bg-violet-600" },
  sky: { icon: "bg-sky-100 text-sky-700", bar: "bg-sky-500", chipOn: "border-sky-400 bg-sky-50 text-sky-800 ring-1 ring-sky-300", tick: "bg-sky-600 text-white", pill: "bg-sky-100 text-sky-700", seg: "text-sky-700", link: "text-sky-700", focus: "focus:ring-sky-300", btn: "bg-sky-600" },
  emerald: { icon: "bg-emerald-100 text-emerald-700", bar: "bg-emerald-500", chipOn: "border-emerald-400 bg-emerald-50 text-emerald-800 ring-1 ring-emerald-300", tick: "bg-emerald-600 text-white", pill: "bg-emerald-100 text-emerald-700", seg: "text-emerald-700", link: "text-emerald-700", focus: "focus:ring-emerald-300", btn: "bg-emerald-600" },
  amber: { icon: "bg-amber-100 text-amber-700", bar: "bg-amber-500", chipOn: "border-amber-400 bg-amber-50 text-amber-900 ring-1 ring-amber-300", tick: "bg-amber-600 text-white", pill: "bg-amber-100 text-amber-800", seg: "text-amber-800", link: "text-amber-800", focus: "focus:ring-amber-300", btn: "bg-amber-600" },
} as const;
type AccentKey = keyof typeof ACCENTS;
const AccentContext = createContext<AccentKey>("violet");
const useAccent = () => ACCENTS[useContext(AccentContext)];

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  const a = useAccent();
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${on ? a.bar : "bg-slate-300"}`}>
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow-md transition-all ${on ? "left-[22px]" : "left-0.5"}`} />
    </button>
  );
}

/** One audience group: coloured icon, title, description, optional switch; its controls open beneath. */
function Group({ accent, icon, title, desc, badge, on, onToggle, children }: { accent: AccentKey; icon: ReactNode; title: string; desc: string; badge?: string; on?: boolean; onToggle?: (v: boolean) => void; children?: ReactNode }) {
  const a = ACCENTS[accent];
  const active = onToggle ? !!on : true;
  return (
    <AccentContext.Provider value={accent}>
      <section className={`relative overflow-hidden rounded-2xl border bg-white transition-all ${active ? "shadow-md" : "opacity-80 hover:opacity-100"}`}>
        <span className={`absolute inset-y-0 left-0 w-1.5 ${active ? a.bar : "bg-slate-200"}`} />
        <header className="flex items-center gap-3.5 py-3.5 pl-6 pr-4">
          <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${active ? a.icon : "bg-slate-100 text-slate-400"}`}>{icon}</span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-[15px] font-semibold text-slate-900">{title}</h4>
              {active && badge && <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${a.pill}`}>{badge}</span>}
            </div>
            <p className="text-xs text-slate-500">{desc}</p>
          </div>
          {onToggle && <Toggle on={!!on} onChange={onToggle} label={title} />}
        </header>
        {active && children && <div className="space-y-5 border-t border-slate-100 bg-slate-50/60 py-5 pl-6 pr-5">{children}</div>}
      </section>
    </AccentContext.Provider>
  );
}

/** Small caption above a set of choices, with a live count and quick actions. */
function FieldHead({ step, label, count, allLabel, onAll, onClear, showAll, showClear }: { step?: number; label: string; count: number; allLabel: string; onAll?: () => void; onClear?: () => void; showAll?: boolean; showClear?: boolean }) {
  const a = useAccent();
  return (
    <div className="mb-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
      {step && <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${a.tick}`}>{step}</span>}
      <span className="text-sm font-semibold text-slate-800">{label}</span>
      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${count ? a.pill : "bg-slate-200/70 text-slate-500"}`}>{count ? `${count} selected` : allLabel}</span>
      <span className="ml-auto flex items-center gap-1 text-xs">
        {showAll && <button type="button" onClick={onAll} className={`rounded-md px-2 py-1 font-semibold hover:bg-white ${a.link}`}>Select All</button>}
        {showClear && <button type="button" onClick={onClear} className="rounded-md px-2 py-1 text-slate-500 hover:bg-white hover:text-slate-800">Clear</button>}
      </span>
    </div>
  );
}

/** Multi-choice chips. Long lists get a search box and a scrolling window. */
function ChipField({ step, label, options, value, onChange, allLabel = "Everyone" }: { step?: number; label: string; options: Opt[]; value: string[]; onChange: (v: string[]) => void; allLabel?: string }) {
  const a = useAccent();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const term = q.trim().toLowerCase();
  const matches = term ? options.filter((o) => o.label.toLowerCase().includes(term)) : options;
  const LIMIT = 14;
  const folded = !term && !open && matches.length > LIMIT;
  // A folded list still shows everything already picked, so a selection is never hidden.
  const shown = folded ? matches.filter((o, i) => i < LIMIT || value.includes(o.value)) : matches;
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  return (
    <div>
      <FieldHead step={step} label={label} count={value.length} allLabel={allLabel}
        showAll={options.length > 1 && value.length < options.length} onAll={() => onChange(options.map((o) => o.value))}
        showClear={value.length > 0} onClear={() => onChange([])} />
      {options.length > LIMIT && (
        <div className="relative mb-2.5">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${label.toLowerCase()}`}
            className={`h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm outline-none focus:ring-2 ${a.focus}`} />
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {shown.map((o) => {
          const on = value.includes(o.value);
          return (
            <button key={o.value} type="button" aria-pressed={on} onClick={() => toggle(o.value)}
              className={`group inline-flex items-center gap-1.5 rounded-lg border py-1.5 pl-2 pr-3 text-[13px] font-medium transition-all ${on ? a.chipOn : "border-slate-200 bg-white text-slate-700 hover:-translate-y-px hover:border-slate-300 hover:shadow-sm"}`}>
              <span className={`flex h-4 w-4 items-center justify-center rounded-full border transition-colors ${on ? `${a.tick} border-transparent` : "border-slate-300 bg-white"}`}>
                {on && <Check className="h-2.5 w-2.5" strokeWidth={3.5} />}
              </span>
              {o.label}
            </button>
          );
        })}
        {shown.length === 0 && <span className="py-1 text-xs text-slate-500">Nothing matches.</span>}
      </div>
      {(folded || (open && !term && matches.length > LIMIT)) && (
        <button type="button" onClick={() => setOpen((v) => !v)} className={`mt-2.5 inline-flex items-center gap-1 text-xs font-semibold ${a.link}`}>
          {folded ? `Show ${matches.length - shown.length} more` : "Show fewer"}
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${folded ? "" : "rotate-180"}`} />
        </button>
      )}
    </div>
  );
}

/** Segmented control: exactly one choice at a time. */
function Segmented<T extends string>({ step, label, value, options, onChange }: { step?: number; label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  const a = useAccent();
  return (
    <div>
      <div className="mb-2.5 flex items-center gap-2.5">
        {step && <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${a.tick}`}>{step}</span>}
        <span className="text-sm font-semibold text-slate-800">{label}</span>
      </div>
      <div role="radiogroup" aria-label={label} className="grid gap-1 rounded-xl bg-slate-200/70 p-1" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
        {options.map(([k, l]) => (
          <button key={k} type="button" role="radio" aria-checked={value === k} onClick={() => onChange(k)}
            className={`rounded-lg px-2 py-2 text-center text-[13px] font-semibold leading-tight transition-all ${value === k ? `bg-white shadow ${a.seg}` : "text-slate-500 hover:text-slate-800"}`}>{l}</button>
        ))}
      </div>
    </div>
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One recipient group: roles, staff (teaching / supporting), students (department / year / hostellers or day scholars) and other officials. */
export function RecipientPicker({ title, hint, value, onChange, options, printed = [] }: { title: string; hint?: string; value: RecipientSpec; onChange: (v: RecipientSpec) => void; options: DocumentOptions | null; printed?: string[] }) {
  const [label, setLabel] = useState("");
  // An older document may hold the Principal / Vice Principal under the staff roles: move them to Roles.
  useEffect(() => { const n = normalizeRecipients(value); if (n !== value) onChange(n); }, [value, onChange]);
  const s = value.students, f = value.staff;
  const setS = (p: Partial<typeof s>) => onChange({ ...value, students: { ...s, ...p } });
  const setF = (p: Partial<typeof f>) => onChange({ ...value, staff: { ...f, ...p } });
  const addLabel = () => { const t = label.trim(); if (t && !value.extraLabels.includes(t)) onChange({ ...value, extraLabels: [...value.extraLabels, t] }); setLabel(""); };

  // Each role is offered once: college-wide roles under Roles, department roles beside the Departments.
  const allRoles = options?.roles ?? [];
  const topRoles = allRoles.filter((r) => !DEPARTMENT_ROLES.includes(r.value) || value.roles.includes(r.value));
  const deptRoles = allRoles.filter((r) => DEPARTMENT_ROLES.includes(r.value) && !value.roles.includes(r.value));
  const extraSelected = f.teachingRoles.filter((v) => !deptRoles.some((r) => r.value === v)).map((v) => ({ value: v, label: allRoles.find((r) => r.value === v)?.label ?? v }));
  const move = (i: number, d: number) => { const o = [...printed]; [o[i], o[i + d]] = [o[i + d], o[i]]; onChange({ ...value, order: o }); };
  const flags = joinedFlags(printed, value);
  const lines = recipientLines(printed, value);
  const staffOn = f.kind !== "NONE";
  const staffText = f.kind === "TEACHING" ? "Teaching staff" : f.kind === "SUPPORTING" ? "Supporting staff" : "All staff";
  const studentText = s.residence === "HOSTELLER" ? "Hostellers" : s.residence === "DAY_SCHOLAR" ? "Day scholars" : "All students";
  const summary: { text: string; accent: AccentKey }[] = [];
  if (value.roles.length) summary.push({ text: plural(value.roles.length, "role"), accent: "violet" });
  if (staffOn) summary.push({ text: staffText, accent: "sky" });
  if (s.enabled) summary.push({ text: studentText, accent: "emerald" });
  if (value.extraLabels.length) summary.push({ text: plural(value.extraLabels.length, "other official"), accent: "amber" });

  return (
    <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-slate-200 bg-white px-6 py-5">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-100 text-slate-700 ring-1 ring-slate-200"><Users className="h-5 w-5" /></div>
        <div className="min-w-0 flex-1">
          <h3 className="text-lg font-semibold leading-tight text-slate-900">{title}</h3>
          {hint && <p className="text-xs text-slate-500">{hint}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {summary.length === 0
            ? <span className="rounded-full border border-dashed border-slate-300 px-3 py-1 text-xs text-slate-500">Nobody chosen yet</span>
            : summary.map((g) => (
              <span key={g.text} className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700">
                <span className={`h-2 w-2 rounded-full ${ACCENTS[g.accent].bar}`} />{g.text}
              </span>
            ))}
        </div>
      </div>

      <div className="space-y-4 bg-slate-50 p-4 sm:p-5">
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="mb-2.5 text-sm font-semibold text-slate-800">How It Prints</div>
          <div role="radiogroup" aria-label="How it prints" className="grid grid-cols-2 gap-1 rounded-xl bg-slate-200/70 p-1">
            {([["INLINE", "All on One Line ( / )"], ["STACKED", "Each on Its Own Line"]] as [RecipientLayout, string][]).map(([k, l]) => (
              <button key={k} type="button" role="radio" aria-checked={!value.joined && (value.layout ?? "INLINE") === k}
                onClick={() => { const { joined: _drop, ...rest } = value; void _drop; onChange({ ...rest, layout: k }); }}
                className={`rounded-lg px-2 py-2 text-center text-[13px] font-semibold leading-tight transition-all ${!value.joined && (value.layout ?? "INLINE") === k ? "bg-white text-slate-900 shadow" : "text-slate-500 hover:text-slate-800"}`}>{l}</button>
            ))}
          </div>
          {printed.length > 1 && (
            <div className="mt-3 space-y-1">
              <p className="text-xs text-slate-500">Use the arrows to change who prints first. Or mix lines: press <b>/</b> on a name to print it on the same line as the one above.</p>
              {printed.map((p, i) => (
                <div key={p} className="flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-1.5 text-[13px] text-slate-800">
                  <span className="min-w-0 flex-1 truncate">{p}</span>
                  <span className="flex shrink-0 gap-0.5">
                    <button type="button" aria-label={`Move ${p} up`} disabled={i === 0} onClick={() => move(i, -1)} className="flex h-6 w-6 items-center justify-center rounded-md text-slate-500 hover:bg-white hover:text-slate-900 disabled:opacity-25"><ChevronUp className="h-4 w-4" /></button>
                    <button type="button" aria-label={`Move ${p} down`} disabled={i === printed.length - 1} onClick={() => move(i, 1)} className="flex h-6 w-6 items-center justify-center rounded-md text-slate-500 hover:bg-white hover:text-slate-900 disabled:opacity-25"><ChevronDown className="h-4 w-4" /></button>
                  </span>
                  {i > 0 && (
                    <button type="button" aria-pressed={flags[i]} title="Print on the same line as the one above, after a slash"
                      onClick={() => onChange({ ...value, joined: printed.filter((l, k) => (k === i ? !flags[k] : flags[k])) })}
                      className={`h-6 w-9 shrink-0 rounded-md border text-xs font-bold transition-colors ${flags[i] ? "border-slate-700 bg-slate-800 text-white" : "bg-white text-slate-500 hover:border-slate-400"}`}>/</button>
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="mt-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3 font-serif text-[13px] text-slate-800">
            {printed.length === 0 ? <span className="font-sans text-xs text-slate-500">Nothing to print yet.</span>
              : lines.map((ln, i) => <div key={i} className="flex"><b className="w-16 shrink-0">{i === 0 ? title : ""}</b><span>{lines.length > 1 ? ": " : ""}{ln.join(" / ")}</span></div>)}
          </div>
        </div>
        <Group accent="violet" icon={<ShieldCheck className="h-5 w-5" />} title="Roles" desc="Address whole office-bearers, such as the Principal or every HOD."
          badge={value.roles.length ? `${value.roles.length} selected` : undefined}>
          <ChipField label="Choose Roles" options={topRoles} value={value.roles} onChange={(roles) => onChange({ ...value, roles })} allLabel="None chosen" />
        </Group>

        <Group accent="sky" icon={<Briefcase className="h-5 w-5" />} title="Faculty and Staff" desc="Teaching and supporting staff, narrowed by role or department."
          on={staffOn} onToggle={(on) => setF({ kind: on ? "ALL" : "NONE" })} badge={staffText}>
          <Segmented<FacultyKind> step={1} label="Who should receive it" value={f.kind} onChange={(kind) => setF({ kind })}
            options={[["ALL", "Teaching and Non-Teaching"], ["TEACHING", "Teaching Only"], ["SUPPORTING", "Supporting Staff Only"]]} />
          {(f.kind === "ALL" || f.kind === "TEACHING") && (
            <ChipField step={2} label="Roles in a Department" options={[...deptRoles, ...extraSelected]} value={f.teachingRoles} onChange={(teachingRoles) => setF({ teachingRoles })} allLabel="All teaching staff" />
          )}
          {(f.kind === "ALL" || f.kind === "SUPPORTING") && (
            <Segmented<SupportingCategoryFilter> step={f.kind === "SUPPORTING" ? 2 : 3} label="Supporting Staff Type" value={f.supportingCategory} onChange={(supportingCategory) => setF({ supportingCategory })}
              options={[["ALL", "Technical and Non-Technical"], ["TECHNICAL", "Technical"], ["NON_TECHNICAL", "Non-Technical"]]} />
          )}
          {f.kind === "TEACHING" && f.teachingRoles.length > 0 && f.teachingRoles.every((r) => COLLEGE_LEVEL_ROLES.includes(r))
            ? <p className="rounded-lg bg-white px-3 py-2 text-xs text-slate-500 ring-1 ring-slate-200">The Principal, Vice Principal and Dean belong to the whole college, so no department choice is needed.</p>
            : <>
              {f.teachingRoles.some((r) => COLLEGE_LEVEL_ROLES.includes(r)) && <p className="rounded-lg bg-white px-3 py-2 text-xs text-slate-500 ring-1 ring-slate-200">Departments narrow the other staff only. The Principal, Vice Principal and Dean always receive it.</p>}
              <ChipField step={f.kind === "ALL" ? 4 : 3} label="Departments" options={asOptions(options?.departments ?? [])} value={f.departments} onChange={(departments) => setF({ departments })} allLabel="All departments" />
            </>}
        </Group>

        <Group accent="emerald" icon={<GraduationCap className="h-5 w-5" />} title="Students" desc="Select departments, years and student categories (hostellers or day scholars)."
          on={s.enabled} onToggle={(enabled) => setS({ enabled })} badge={studentText}>
          <ChipField step={1} label="Departments" options={asOptions(options?.departments ?? [])} value={s.departments} onChange={(departments) => setS({ departments })} allLabel="All departments" />
          <ChipField step={2} label="Years" options={(options?.years ?? []).map((y) => ({ value: String(y), label: `Year ${y}` }))} value={s.years.map(String)}
            onChange={(v) => setS({ years: v.map(Number).sort((a, b) => a - b) })} allLabel="All years" />
          {(options?.courses.length ?? 0) > 1 && <ChipField step={3} label="Courses" options={asOptions(options?.courses ?? [])} value={s.courses} onChange={(courses) => setS({ courses })} allLabel="All courses" />}
          <Segmented<ResidenceFilter> step={(options?.courses.length ?? 0) > 1 ? 4 : 3} label="Residence" value={s.residence} onChange={(residence) => setS({ residence })}
            options={[["ALL", "Hostellers and Day Scholars"], ["HOSTELLER", "Hostellers Only"], ["DAY_SCHOLAR", "Day Scholars Only"]]} />
        </Group>

        <Group accent="amber" icon={<UserPlus className="h-5 w-5" />} title="Other Officials" desc="Printed exactly as typed, for people without a login, such as the Registrar."
          badge={value.extraLabels.length ? `${value.extraLabels.length} added` : undefined}>
          <div className="flex gap-2">
            <input value={label} onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addLabel(); } }}
              placeholder="Type a name or designation and press Enter"
              className={`h-10 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:ring-2 ${ACCENTS.amber.focus}`} />
            <button type="button" onClick={addLabel} disabled={!label.trim()}
              className={`rounded-lg px-5 text-sm font-semibold text-white shadow-sm transition-opacity disabled:opacity-40 ${ACCENTS.amber.btn}`}>Add</button>
          </div>
          {value.extraLabels.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {value.extraLabels.map((l) => (
                <span key={l} className={`inline-flex items-center gap-2 rounded-lg border py-1.5 pl-3 pr-1.5 text-[13px] font-medium ${ACCENTS.amber.chipOn}`}>{l}
                  <button type="button" aria-label={`Remove ${l}`} className="flex h-5 w-5 items-center justify-center rounded-md hover:bg-amber-600 hover:text-white"
                    onClick={() => onChange({ ...value, extraLabels: value.extraLabels.filter((x) => x !== l) })}><X className="h-3.5 w-3.5" /></button>
                </span>
              ))}
            </div>
          )}
        </Group>
      </div>
    </div>
  );
}
