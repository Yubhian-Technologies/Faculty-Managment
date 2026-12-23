"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Building2, CalendarDays, ChevronDown, ChevronRight, Download, ExternalLink, MapPin, Search, SlidersHorizontal, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/shared/PageHeader";
import { downloadTableXlsx } from "@/lib/attendance/tableExport";
import { cn, dmy } from "@/lib/utils";
import type { DirectoryResponse, DirectoryRow } from "@/lib/eventsDirectory/types";

// Events directory. One filter bar drives everything on the page: Overview (numbers + ranked breakdowns that can be clicked
// to filter) and Events (a clean, paged list; open a row for every detail). Excel export keeps the layout of the faculty
// profile export "FDPs, Workshops, MOOCs & Certifications". Profile entries and approved requests are merged on the server.

const SOURCE_LABEL = { PROFILE: "Profile", REQUEST: "Event Request", BOTH: "Profile + Request" } as const;
const PAGE_SIZE = 20;

async function fetchDirectory(): Promise<DirectoryResponse> {
  const res = await fetch("/api/college/events-directory", { cache: "no-store" });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json as { error?: string }).error ?? "Unable to load events.");
  return json as DirectoryResponse;
}

/** "ONLINE COURSE" / "workshop" -> "Online Course" / "Workshop"; mixed-case labels are kept. */
const tidy = (s: string) => (s && (s === s.toUpperCase() || s === s.toLowerCase())
  ? s.toLowerCase().replace(/(^|[\s/(-])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase()) : s);

interface Item {
  r: DirectoryRow;
  title: string; from: string; to: string; weeks: string; place: string; mode: string; level: string;
  type: string; role: string; year: string; sort: string; get: (label: string) => string;
}

const SECTIONS: { title: string; labels: string[] }[] = [
  { title: "Program", labels: ["Duration", "Number of Weeks", "National / International", "Mode of the Program"] },
  { title: "Audience", labels: ["Beneficiaries", "Total Count", "Internal Count", "External Count"] },
  { title: "People", labels: ["Name of the Faculty / Coordinator", "Number of Resource Persons", "Resource Persons - Details", "Co-Conducting Faculty"] },
  { title: "Notes", labels: ["Certification Type", "Remark", "Other Details"] },
];

type Filters = { q: string; dept: string; type: string; role: string; year: string; mode: string; level: string; source: string; person: string };
const NO_FILTERS: Filters = { q: "", dept: "", type: "", role: "", year: "", mode: "", level: "", source: "", person: "" };

// ── small pieces ─────────────────────────────────────────────────────────────

function Select({ value, onChange, label, options, className }: { value: string; onChange: (v: string) => void; label: string; options: string[]; className?: string }) {
  return (
    <label className={cn("relative block", className)}>
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}
        className={cn("h-9 w-full appearance-none rounded-md border bg-background pl-3 pr-8 text-sm outline-none focus:ring-2 focus:ring-primary/30", value ? "border-primary/50 font-medium text-foreground" : "text-muted-foreground")}>
        <option value="">{label}</option>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
    </label>
  );
}

function Pill({ children, tone }: { children: ReactNode; tone: "blue" | "green" | "slate" | "amber" }) {
  const tones = {
    blue: "bg-blue-50 text-blue-700 ring-blue-200 dark:bg-blue-500/10 dark:text-blue-300 dark:ring-blue-500/30",
    green: "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/30",
    amber: "bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-500/30",
    slate: "bg-muted text-foreground/80 ring-border",
  };
  return <span className={cn("inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", tones[tone])}>{children}</span>;
}

function Stat({ label, value, hint, icon }: { label: string; value: number; hint?: string; icon: ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border bg-card p-4">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">{icon}</div>
      <div className="min-w-0">
        <p className="text-2xl font-semibold leading-none tabular-nums">{value.toLocaleString("en-IN")}</p>
        <p className="mt-1 truncate text-sm text-muted-foreground">{label}</p>
        {hint && <p className="truncate text-xs text-muted-foreground/80">{hint}</p>}
      </div>
    </div>
  );
}

interface BarLine { key: string; label: string; count: number; sub?: string }

/** A ranked list with proportional bars. Rows can be clicked to filter by them. */
function Ranked({ title, lines, active, onPick, limit = 8, empty = "Nothing to show." }:
  { title: string; lines: BarLine[]; active?: string; onPick?: (key: string) => void; limit?: number; empty?: string }) {
  const [all, setAll] = useState(false);
  const shown = all ? lines : lines.slice(0, limit);
  const max = Math.max(1, ...lines.map((l) => l.count));
  return (
    <section className="rounded-xl border bg-card">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        <span className="text-xs text-muted-foreground">{lines.length}</span>
      </div>
      <ul className="divide-y">
        {shown.map((l) => (
          <li key={l.key}>
            <button type="button" disabled={!onPick} onClick={() => onPick?.(l.key)}
              className={cn("group flex w-full items-center gap-3 px-4 py-2.5 text-left", onPick && "hover:bg-muted/50", active === l.key && "bg-primary/5")}>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <span className={cn("truncate text-sm", active === l.key && "font-semibold text-primary")}>{l.label}</span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">{l.count}</span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className={cn("h-full rounded-full", active === l.key ? "bg-primary" : "bg-primary/60")} style={{ width: `${(l.count / max) * 100}%` }} />
                </div>
                {l.sub && <p className="mt-1 truncate text-xs text-muted-foreground">{l.sub}</p>}
              </div>
            </button>
          </li>
        ))}
        {!lines.length && <li className="px-4 py-6 text-center text-sm text-muted-foreground">{empty}</li>}
      </ul>
      {lines.length > limit && (
        <button type="button" onClick={() => setAll(!all)} className="w-full border-t px-4 py-2 text-center text-sm font-medium text-primary hover:bg-muted/40">
          {all ? "Show Less" : `Show All ${lines.length}`}
        </button>
      )}
    </section>
  );
}

function Detail({ it, showDept }: { it: Item; showDept: boolean }) {
  const { r } = it;
  return (
    <div className="grid gap-x-10 gap-y-5 border-t bg-muted/30 px-5 py-4 md:grid-cols-2 xl:grid-cols-4">
      {SECTIONS.map((sec) => {
        const rows = sec.labels.map((l) => [l, it.get(l)] as const).filter(([, v]) => v);
        if (!rows.length) return null;
        return (
          <div key={sec.title}>
            <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{sec.title}</h4>
            <dl className="space-y-2 text-sm">
              {rows.map(([l, v]) => (
                <div key={l}><dt className="text-xs text-muted-foreground">{l}</dt><dd className="whitespace-pre-wrap break-words">{v}</dd></div>
              ))}
            </dl>
          </div>
        );
      })}
      <div>
        <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Record</h4>
        <dl className="space-y-2 text-sm">
          <div><dt className="text-xs text-muted-foreground">Faculty</dt><dd>{r.facultyName} <span className="text-muted-foreground">({r.employeeId})</span></dd></div>
          {showDept && <div><dt className="text-xs text-muted-foreground">Department</dt><dd>{r.department}</dd></div>}
          <div><dt className="text-xs text-muted-foreground">Source</dt><dd>{SOURCE_LABEL[r.source]}</dd></div>
          {r.eventType && <div><dt className="text-xs text-muted-foreground">Event Request Type</dt><dd>{r.eventType}</dd></div>}
        </dl>
        {(r.certificateUrl || r.brochureUrl) && (
          <div className="mt-3 flex flex-wrap gap-2">
            {r.certificateUrl && <a href={r.certificateUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md border bg-background px-2.5 py-1 text-xs font-medium hover:bg-muted"><ExternalLink className="h-3 w-3" />Certificate</a>}
            {r.brochureUrl && <a href={r.brochureUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md border bg-background px-2.5 py-1 text-xs font-medium hover:bg-muted"><ExternalLink className="h-3 w-3" />Brochure</a>}
          </div>
        )}
      </div>
    </div>
  );
}

// ── page ─────────────────────────────────────────────────────────────────────

export function EventsDirectory() {
  const { data, isLoading, isError, error, refetch } = useQuery({ queryKey: ["events-directory"], queryFn: fetchDirectory, staleTime: 30_000 });
  const [tab, setTab] = useState<"overview" | "events">("overview");
  const [f, setF] = useState<Filters>(NO_FILTERS);
  const [more, setMore] = useState(false);
  const [sort, setSort] = useState<"new" | "old" | "name" | "dept">("new");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);

  const set = (k: keyof Filters) => (v: string) => { setF((p) => ({ ...p, [k]: v })); setPage(1); };
  const toggle = (k: keyof Filters, v: string) => { setF((p) => ({ ...p, [k]: p[k] === v ? "" : v })); setPage(1); };

  const columns = useMemo(() => data?.columns ?? [], [data]);
  const items = useMemo<Item[]>(() => (data?.rows ?? []).map((r) => {
    const get = (label: string) => dmy(r.cells[columns.indexOf(label)] ?? "");
    const raw = (label: string) => r.cells[columns.indexOf(label)] ?? "";
    const from = raw("From Date");
    return {
      r, get, title: get("Title of the Program"), from: dmy(from), to: dmy(raw("To Date")), weeks: raw("Number of Weeks"),
      place: raw("Place"), mode: raw("Mode of the Program"), level: raw("National / International"),
      type: tidy(r.typeLabel), role: r.role, year: r.year ? String(r.year) : "", sort: from || "",
    };
  }), [data, columns]);

  const facets = useMemo(() => {
    const uniq = (pick: (i: Item) => string) => Array.from(new Set(items.map(pick).filter(Boolean)));
    return {
      depts: uniq((i) => i.r.department).sort(), types: uniq((i) => i.type).sort(), roles: uniq((i) => i.role).sort(),
      years: uniq((i) => i.year).sort().reverse(), modes: uniq((i) => i.mode).sort(), levels: uniq((i) => i.level).sort(),
      sources: uniq((i) => SOURCE_LABEL[i.r.source]).sort(),
    };
  }, [items]);

  const filtered = useMemo(() => {
    const q = f.q.trim().toLowerCase();
    return items.filter((i) =>
      (!f.dept || i.r.department === f.dept) && (!f.type || i.type === f.type) && (!f.role || i.role === f.role) && (!f.year || i.year === f.year)
      && (!f.mode || i.mode === f.mode) && (!f.level || i.level === f.level) && (!f.source || SOURCE_LABEL[i.r.source] === f.source)
      && (!f.person || `${i.r.employeeId}|${i.r.facultyName}` === f.person)
      && (!q || i.title.toLowerCase().includes(q) || i.r.facultyName.toLowerCase().includes(q) || i.r.employeeId.toLowerCase().includes(q) || i.place.toLowerCase().includes(q)));
  }, [items, f]);

  // Numbers follow the filters. An event shared by co-conductors is one event, listed under each person.
  const stats = useMemo(() => {
    const events = new Map<string, Item>();
    for (const i of filtered) if (!events.has(i.r.eventKey)) events.set(i.r.eventKey, i);
    const list = Array.from(events.values());
    const tally = (pick: (i: Item) => string, src: Item[]) => {
      const m = new Map<string, number>();
      for (const i of src) { const k = pick(i); if (k) m.set(k, (m.get(k) ?? 0) + 1); }
      return m;
    };
    const byType = Array.from(tally((i) => i.type, list), ([label, count]) => ({ key: label, label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    const deptMap = new Map<string, { events: Map<string, Item>; people: Set<string> }>();
    const peopleMap = new Map<string, { name: string; id: string; dept: string; n: number; types: Map<string, number> }>();
    for (const i of filtered) {
      const d = i.r.department || "-";
      const e = deptMap.get(d) ?? { events: new Map(), people: new Set() };
      e.events.set(i.r.eventKey, i); e.people.add(i.r.employeeId || i.r.facultyName); deptMap.set(d, e);
      const pk = `${i.r.employeeId}|${i.r.facultyName}`;
      const p = peopleMap.get(pk) ?? { name: i.r.facultyName, id: i.r.employeeId, dept: i.r.department, n: 0, types: new Map() };
      p.n++; p.types.set(i.type, (p.types.get(i.type) ?? 0) + 1); peopleMap.set(pk, p);
    }
    return {
      total: list.length, entries: filtered.length, people: peopleMap.size,
      participated: list.filter((i) => i.role === "Participated").length, conducted: list.filter((i) => i.role === "Conducted").length,
      byType,
      byDept: Array.from(deptMap, ([d, v]) => ({ key: d, label: d, count: v.events.size, sub: `${v.people.size} faculty` })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
      byPerson: Array.from(peopleMap, ([k, p]) => ({
        key: k, label: p.name, count: p.n,
        sub: [p.id, p.dept, Array.from(p.types, ([t, c]) => `${t} ${c}`).join(" · ")].filter(Boolean).join(" · "),
      })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    };
  }, [filtered]);

  const ordered = useMemo(() => {
    const cmp: Record<typeof sort, (a: Item, b: Item) => number> = {
      new: (a, b) => b.sort.localeCompare(a.sort), old: (a, b) => (a.sort || "9").localeCompare(b.sort || "9"),
      name: (a, b) => a.r.facultyName.localeCompare(b.r.facultyName), dept: (a, b) => a.r.department.localeCompare(b.r.department) || a.r.facultyName.localeCompare(b.r.facultyName),
    };
    return [...filtered].sort(cmp[sort]);
  }, [filtered, sort]);

  const pages = Math.max(1, Math.ceil(ordered.length / PAGE_SIZE));
  const cur = Math.min(page, pages);
  const visible = ordered.slice((cur - 1) * PAGE_SIZE, cur * PAGE_SIZE);

  const showDept = data?.scope === "COLLEGE" || (data?.scope === "DEPARTMENT" && facets.depts.length > 1);
  const activeChips = (Object.keys(f) as (keyof Filters)[]).filter((k) => f[k]).map((k) => ({ k, v: k === "person" ? f.person.split("|")[1] : f[k] }));
  const moreActive = !!(f.role || f.mode || f.level || f.source);

  const exportXlsx = () => {
    // Same sheet as the faculty export: Employee ID, Full Name, S.No (per person), then the entry's columns (+ Department, Source).
    const sorted = [...filtered].sort((x, y) => x.r.department.localeCompare(y.r.department) || x.r.facultyName.localeCompare(y.r.facultyName) || x.r.employeeId.localeCompare(y.r.employeeId));
    const seen = new Map<string, number>();
    const rows = sorted.map(({ r }) => {
      const k = `${r.employeeId}|${r.facultyName}`; const n = (seen.get(k) ?? 0) + 1; seen.set(k, n);
      return [r.employeeId, r.facultyName, r.department, n, ...r.cells, SOURCE_LABEL[r.source]];
    });
    return downloadTableXlsx(
      { title: "FDPs, Workshops, MOOCs & Certifications", subtitle: [f.dept, f.type, f.year].filter(Boolean).join(" · ") || undefined,
        headers: ["Employee ID", "Full Name (as per SSC)", "Department", "S.No", ...columns, "Source"], rows },
      `events_directory_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const scopeText = data?.scope === "COLLEGE" ? "Every event in the college" : data?.scope === "DEPARTMENT" ? "Events in your department" : "Your events";

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Events" description={`${scopeText}: FDPs, workshops, MOOCs, certifications and approved event requests.`}
        actions={<Button variant="outline" onClick={() => void exportXlsx()} disabled={!filtered.length}><Download className="mr-2 h-4 w-4" />Export Excel</Button>} />

      {isLoading && <div className="space-y-3">{[0, 1, 2].map((i) => <div key={i} className="h-24 animate-pulse rounded-xl bg-muted" />)}</div>}
      {isError && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
          <p className="text-destructive">{(error as Error).message}</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => void refetch()}>Try Again</Button>
        </div>
      )}

      {data && (
        <div className="space-y-5">
          {/* Filters: one bar for the whole page */}
          <div className="sticky top-0 z-20 -mx-1 space-y-2 rounded-xl border bg-background/95 p-3 shadow-sm backdrop-blur">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-56 flex-1">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input className="h-9 pl-9" placeholder="Search title, faculty, Employee ID or place" value={f.q} onChange={(e) => set("q")(e.target.value)} />
              </div>
              {showDept && <Select className="w-52" value={f.dept} onChange={set("dept")} label="All Departments" options={facets.depts} />}
              <Select className="w-44" value={f.type} onChange={set("type")} label="All Types" options={facets.types} />
              <Select className="w-32" value={f.year} onChange={set("year")} label="All Years" options={facets.years} />
              <Button type="button" variant={more || moreActive ? "secondary" : "outline"} size="sm" className="h-9" onClick={() => setMore(!more)}>
                <SlidersHorizontal className="mr-1.5 h-4 w-4" />More Filters{moreActive ? " •" : ""}
              </Button>
            </div>
            {(more || moreActive) && (
              <div className="flex flex-wrap items-center gap-2 border-t pt-2">
                <Select className="w-44" value={f.role} onChange={set("role")} label="Participated / Conducted" options={facets.roles} />
                <Select className="w-36" value={f.mode} onChange={set("mode")} label="Any Mode" options={facets.modes} />
                <Select className="w-44" value={f.level} onChange={set("level")} label="National / International" options={facets.levels} />
                <Select className="w-44" value={f.source} onChange={set("source")} label="Any Source" options={facets.sources} />
              </div>
            )}
            {activeChips.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 border-t pt-2">
                {activeChips.map(({ k, v }) => (
                  <button key={k} type="button" onClick={() => set(k)("")} className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary hover:bg-primary/20">
                    {k === "q" ? `"${v}"` : v}<X className="h-3 w-3" />
                  </button>
                ))}
                <button type="button" onClick={() => { setF(NO_FILTERS); setPage(1); }} className="ml-1 text-xs font-medium text-muted-foreground underline-offset-2 hover:underline">Clear All</button>
              </div>
            )}
          </div>

          {/* Summary: always visible, follows the filters */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Events" value={stats.total} hint={stats.entries !== stats.total ? `${stats.entries} entries on profiles` : undefined} icon={<CalendarDays className="h-5 w-5" />} />
            <Stat label="Faculty Involved" value={stats.people} icon={<Users className="h-5 w-5" />} />
            <Stat label="Participated" value={stats.participated} icon={<Building2 className="h-5 w-5" />} />
            <Stat label="Conducted" value={stats.conducted} icon={<Building2 className="h-5 w-5" />} />
          </div>

          <div className="inline-flex rounded-lg border bg-muted/40 p-1 text-sm">
            {([["overview", "Overview"], ["events", `Events (${filtered.length})`]] as const).map(([k, label]) => (
              <button key={k} type="button" onClick={() => setTab(k)} className={cn("rounded-md px-4 py-1.5 font-medium", tab === k ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>{label}</button>
            ))}
          </div>

          {tab === "overview" && (
            <div className="grid gap-4 lg:grid-cols-2">
              <Ranked title="Events by Type" lines={stats.byType} active={f.type} onPick={(k) => toggle("type", k)} empty="No events match the filters." />
              {showDept
                ? <Ranked title="Events by Department" lines={stats.byDept} active={f.dept} onPick={(k) => toggle("dept", k)} empty="No events match the filters." />
                : <Ranked title="Top Faculty" lines={stats.byPerson} onPick={(k) => { toggle("person", k); setTab("events"); }} />}
              {showDept && (
                <div className="lg:col-span-2">
                  <Ranked title="Events per Faculty" lines={stats.byPerson} limit={10} onPick={(k) => { toggle("person", k); setTab("events"); }} empty="No events match the filters." />
                </div>
              )}
            </div>
          )}

          {tab === "events" && (
            <section className="rounded-xl border bg-card">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
                <p className="text-sm text-muted-foreground">
                  <span className="font-semibold text-foreground">{ordered.length}</span> {ordered.length === 1 ? "entry" : "entries"}
                  {ordered.length !== items.length && <> of {items.length}</>}
                </p>
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                  Sort By
                  <select value={sort} onChange={(e) => { setSort(e.target.value as typeof sort); setPage(1); }} className="h-9 rounded-md border bg-background px-2 text-sm text-foreground">
                    <option value="new">Newest First</option><option value="old">Oldest First</option><option value="name">Faculty (A-Z)</option><option value="dept">Department</option>
                  </select>
                </label>
              </div>
              <ul className="divide-y">
                {visible.map((it) => {
                  const isOpen = open === it.r.key;
                  const when = it.from ? (it.to && it.to !== it.from ? `${it.from} – ${it.to}` : it.from) : it.weeks ? `${it.weeks} weeks` : "No date";
                  return (
                    <li key={it.r.key}>
                      <button type="button" onClick={() => setOpen(isOpen ? null : it.r.key)} className={cn("flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-muted/40", isOpen && "bg-muted/40")}>
                        {isOpen ? <ChevronDown className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />}
                        <div className="min-w-0 flex-1">
                          <p className="font-medium leading-snug">{it.title || "Untitled event"}</p>
                          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                            <span className="inline-flex items-center gap-1"><CalendarDays className="h-3 w-3" />{when}</span>
                            {it.place && <span className="inline-flex min-w-0 items-center gap-1"><MapPin className="h-3 w-3 shrink-0" /><span className="truncate">{it.place}</span></span>}
                          </p>
                          <p className="mt-1.5 text-sm">
                            {it.r.facultyName}<span className="text-muted-foreground"> · {it.r.employeeId}{showDept && it.r.department ? ` · ${it.r.department}` : ""}</span>
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1.5">
                          <Pill tone="slate">{it.type}</Pill>
                          {it.role && <Pill tone={it.role === "Conducted" ? "green" : "blue"}>{it.role}</Pill>}
                          {it.r.source === "REQUEST" && <Pill tone="amber">Not on profile</Pill>}
                        </div>
                      </button>
                      {isOpen && <Detail it={it} showDept={showDept} />}
                    </li>
                  );
                })}
                {!visible.length && (
                  <li className="px-4 py-12 text-center">
                    <p className="font-medium">No events found</p>
                    <p className="mt-1 text-sm text-muted-foreground">Try removing a filter.</p>
                    <Button variant="outline" size="sm" className="mt-3" onClick={() => { setF(NO_FILTERS); setPage(1); }}>Clear All Filters</Button>
                  </li>
                )}
              </ul>
              {pages > 1 && (
                <div className="flex items-center justify-between border-t px-4 py-2.5 text-sm">
                  <span className="text-muted-foreground">{(cur - 1) * PAGE_SIZE + 1}–{Math.min(cur * PAGE_SIZE, ordered.length)} of {ordered.length}</span>
                  <div className="flex items-center gap-2">
                    <Button variant="outline" size="sm" disabled={cur <= 1} onClick={() => setPage(cur - 1)}>Previous</Button>
                    <span className="tabular-nums text-muted-foreground">Page {cur} of {pages}</span>
                    <Button variant="outline" size="sm" disabled={cur >= pages} onClick={() => setPage(cur + 1)}>Next</Button>
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
