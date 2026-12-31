"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { DataStatus } from "./DataStatus";
import { Input } from "@/components/ui/input";
import { istDateKey } from "@/lib/attendance/istTime";
import { dmy } from "@/lib/utils";
import type { StatusSnapshot } from "@/lib/status/collectStatus";
import { groupRows, sumRows, type Totals, type WhatsappRow } from "@/lib/status/whatsappStats";

// Private status page (VIT and VWU only): passcode first, then one call to /api/status/snapshot every minute.
// The server returns a stored snapshot (rebuilt at most every 5 minutes), so leaving this tab open costs one
// document read a minute. The WhatsApp section has its own date filter and reads run summaries only.

const POLL_MS = 60_000;
const fmt = (n: number) => n.toLocaleString("en-IN");
const ago = (t: number | null) => {
  if (!t) return "never";
  const m = Math.round((Date.now() - t) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
const pct = (part: number, total: number) => (total > 0 ? `${Math.round((part / total) * 1000) / 10}%` : "-");
const duration = (sec: number) => {
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
};

function Dot({ ok }: { ok: boolean | null }) {
  const c = ok === null ? "bg-slate-400" : ok ? "bg-emerald-500" : "bg-red-500";
  return <span className={`inline-block h-2.5 w-2.5 rounded-full ${c}`} />;
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border bg-white p-4 shadow-sm">
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold text-slate-900">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

function Section({ title, children, note }: { title: string; children: React.ReactNode; note?: string }) {
  return (
    <section className="rounded-xl border bg-white p-4 shadow-sm">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        {note && <span className="text-xs text-slate-500">{note}</span>}
      </div>
      {children}
    </section>
  );
}

/** 24 hours of checks as a row of bars: green = all services answered, red = one did not, grey = not sampled. */
function UptimeBar({ points, end }: { points: StatusSnapshot["history"]; end: number }) {
  const slots = 96;
  const span = 24 * 3600_000 / slots;
  const cells = Array.from({ length: slots }, (_, i) => {
    const from = end - (slots - i) * span;
    const inSlot = points.filter((p) => p.t > from && p.t <= from + span);
    return inSlot.length === 0 ? null : inSlot.every((p) => p.ok);
  });
  const sampled = points.filter((p) => p.t > end - 24 * 3600_000);
  const up = sampled.length ? Math.round((sampled.filter((p) => p.ok).length / sampled.length) * 1000) / 10 : null;
  return (
    <div>
      <div className="flex h-8 gap-px">
        {cells.map((c, i) => (
          <div key={i} className={`flex-1 rounded-sm ${c === null ? "bg-slate-200" : c ? "bg-emerald-500" : "bg-red-500"}`} />
        ))}
      </div>
      <div className="mt-1 flex justify-between text-xs text-slate-500">
        <span>24 hours ago</span>
        <span>{up === null ? "No samples yet" : `${up}% of sampled checks passed`}</span>
        <span>Now</span>
      </div>
    </div>
  );
}

function Bars({ values, label, color = "bg-sky-500" }: { values: number[]; label: (v: number) => string; color?: string }) {
  const max = Math.max(1, ...values);
  return (
    <div className="flex h-16 items-end gap-px">
      {values.map((v, i) => (
        <div key={i} title={label(v)} className={`flex-1 rounded-t-sm ${color}`} style={{ height: `${Math.max(4, (v / max) * 100)}%` }} />
      ))}
    </div>
  );
}

// ── WhatsApp delivery, with a date filter ────────────────────────────────────────────────────────────────────
const addDays = (key: string, n: number) => new Date(Date.parse(`${key}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
type Preset = "today" | "yesterday" | "7d" | "30d" | "month" | "custom";
function presetRange(p: Exclude<Preset, "custom">, today: string): { from: string; to: string } {
  if (p === "today") return { from: today, to: today };
  if (p === "yesterday") return { from: addDays(today, -1), to: addDays(today, -1) };
  if (p === "7d") return { from: addDays(today, -6), to: today };
  if (p === "30d") return { from: addDays(today, -29), to: today };
  return { from: `${today.slice(0, 7)}-01`, to: today };
}
const PRESETS: { id: Preset; label: string }[] = [
  { id: "today", label: "Today" }, { id: "yesterday", label: "Yesterday" }, { id: "7d", label: "Last 7 Days" },
  { id: "30d", label: "Last 30 Days" }, { id: "month", label: "This Month" }, { id: "custom", label: "Custom" },
];

function DeliveryTable({ head, rows }: { head: string; rows: { key: string; label: string; totals: Totals }[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
          <tr>{[head, "Messages", "Delivered", "Read", "Awaiting", "Failed", "No Number", "Delivered %"].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t">
              <td className="px-3 py-2 font-medium text-slate-900">{r.label}</td>
              <td className="px-3 py-2">{fmt(r.totals.total)}</td>
              <td className="px-3 py-2">{fmt(r.totals.delivered)}</td>
              <td className="px-3 py-2">{fmt(r.totals.read)}</td>
              <td className="px-3 py-2">{fmt(r.totals.awaiting)}</td>
              <td className={`px-3 py-2 ${r.totals.failed ? "text-red-600" : ""}`}>{fmt(r.totals.failed)}</td>
              <td className="px-3 py-2">{fmt(r.totals.noNumber)}</td>
              <td className="px-3 py-2">{pct(r.totals.delivered, r.totals.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function WhatsappSection({ colleges, onAuthLost }: { colleges: { id: string; tag: string; name: string }[]; onAuthLost: () => void }) {
  const today = istDateKey(new Date());
  const [preset, setPreset] = useState<Preset>("7d");
  const [range, setRange] = useState(() => presetRange("7d", today));
  const [collegeId, setCollegeId] = useState("ALL");
  const [rows, setRows] = useState<WhatsappRow[] | null>(null);
  const [reads, setReads] = useState(0);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);

  const valid = range.from && range.to && range.from <= range.to;
  useEffect(() => {
    if (!valid) return;
    let alive = true;
    const id = setTimeout(async () => {
      setLoading(true); setErr("");
      try {
        const res = await fetch(`/api/status/whatsapp?from=${range.from}&to=${range.to}`, { cache: "no-store" });
        if (res.status === 401) { onAuthLost(); return; }
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Unable to load WhatsApp figures.");
        if (alive) { setRows(data.rows); setReads(data.reads); }
      } catch (e) {
        if (alive) setErr(e instanceof Error ? e.message : "Unable to load WhatsApp figures.");
      } finally { if (alive) setLoading(false); }
    }, 0);
    return () => { alive = false; clearTimeout(id); };
  }, [range.from, range.to, valid, onAuthLost]);

  const shown = useMemo(() => (rows ?? []).filter((r) => collegeId === "ALL" || r.collegeId === collegeId), [rows, collegeId]);
  const totals = sumRows(shown);
  const byDay = groupRows(shown, (r) => r.date).map((g) => ({ key: g.key, label: dmy(g.key), totals: g.totals }));
  const byKind = groupRows(shown, (r) => r.label).map((g) => ({ key: g.key, label: g.key, totals: g.totals }));
  const byCollege = groupRows(shown, (r) => r.collegeName).map((g) => ({ key: g.key, label: g.key, totals: g.totals }));

  return (
    <Section title="WhatsApp Delivery" note={rows ? `${fmt(reads)} documents read · ${dmy(range.from)} to ${dmy(range.to)}` : undefined}>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button key={p.id} onClick={() => { setPreset(p.id); if (p.id !== "custom") setRange(presetRange(p.id, today)); }}
              className={`rounded-lg border px-3 py-1.5 text-sm ${preset === p.id ? "border-slate-900 bg-slate-900 text-white" : "bg-white hover:bg-slate-50"}`}>{p.label}</button>
          ))}
        </div>
        {preset === "custom" && (
          <div className="flex items-end gap-2">
            <label className="text-xs text-slate-500">From<Input type="date" value={range.from} max={range.to || today} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} /></label>
            <label className="text-xs text-slate-500">To<Input type="date" value={range.to} min={range.from || undefined} max={today} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} /></label>
          </div>
        )}
        <label className="text-xs text-slate-500">College
          <select value={collegeId} onChange={(e) => setCollegeId(e.target.value)} className="mt-1 block rounded-lg border bg-white px-3 py-2 text-sm text-slate-900">
            <option value="ALL">All (VIT + VWU)</option>
            {colleges.map((c) => <option key={c.id} value={c.id}>{c.tag} - {c.name}</option>)}
          </select>
        </label>
      </div>
      {!valid && <p className="text-sm text-red-600">Pick a From date that is not after the To date.</p>}
      {err && <p className="text-sm text-red-600">{err}</p>}
      {loading && !rows && <p className="text-sm text-slate-500">Loading...</p>}
      {rows && (
        <div className={loading ? "opacity-60" : ""}>
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Tile label="Messages" value={fmt(totals.total)} />
            <Tile label="Delivered" value={pct(totals.delivered, totals.total)} sub={`${fmt(totals.delivered)} of ${fmt(totals.total)}`} />
            <Tile label="Read" value={fmt(totals.read)} sub={pct(totals.read, totals.total)} />
            <Tile label="Awaiting" value={fmt(totals.awaiting)} />
            <Tile label="Failed" value={fmt(totals.failed)} sub={pct(totals.failed, totals.total)} />
            <Tile label="No Parent Number" value={fmt(totals.noNumber)} sub="students skipped" />
          </div>
          {shown.length === 0 ? <p className="text-sm text-slate-500">No WhatsApp messages in this period.</p> : (
            <div className="space-y-5">
              <DeliveryTable head="Date" rows={byDay} />
              <DeliveryTable head="Message Type" rows={byKind} />
              {collegeId === "ALL" && <DeliveryTable head="College" rows={byCollege} />}
            </div>
          )}
        </div>
      )}
    </Section>
  );
}

export default function StatusPage() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [snap, setSnap] = useState<StatusSnapshot | null>(null);
  const [cached, setCached] = useState(true);
  const [loadErr, setLoadErr] = useState("");
  const [tab, setTab] = useState<"overview" | "data">("overview");

  const load = useCallback(async (force = false) => {
    try {
      const res = await fetch(`/api/status/snapshot${force ? "?force=1" : ""}`, { cache: "no-store" });
      if (res.status === 401) { setAuthed(false); return; }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Unable to load the status.");
      setSnap(data.snapshot); setCached(!!data.cached); setAuthed(true); setLoadErr("");
    } catch (e) {
      setLoadErr(e instanceof Error ? e.message : "Unable to load the status.");
      setAuthed((a) => a ?? false);
    }
  }, []);
  const authLost = useCallback(() => setAuthed(false), []);

  useEffect(() => { const id = setTimeout(() => void load(), 0); return () => clearTimeout(id); }, [load]);
  useEffect(() => {
    if (!authed) return;
    const id = setInterval(() => { if (document.visibilityState === "visible") void load(); }, POLL_MS);
    return () => clearInterval(id);
  }, [authed, load]);

  async function unlock(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr("");
    try {
      const res = await fetch("/api/status/unlock", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ passcode: code }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setErr(data.error ?? "Unable to check the passcode."); return; }
      setCode(""); await load();
    } finally { setBusy(false); }
  }

  if (authed === null) return <main className="min-h-screen bg-slate-50" />;

  if (!authed || !snap) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
        <form onSubmit={unlock} className="w-full max-w-xs rounded-2xl border bg-white p-6 shadow-sm">
          <h1 className="text-lg font-semibold text-slate-900">System Status</h1>
          <p className="mt-1 text-sm text-slate-500">Enter the passcode to continue.</p>
          <input
            type="password" inputMode="numeric" autoComplete="off" autoFocus value={code} onChange={(e) => setCode(e.target.value)}
            className="mt-4 w-full rounded-lg border px-3 py-2 text-center text-lg tracking-widest outline-none focus:ring-2 focus:ring-sky-500"
            aria-label="Passcode"
          />
          {(err || loadErr) && <p className="mt-2 text-sm text-red-600">{err || loadErr}</p>}
          <button disabled={busy || !code} className="mt-4 w-full rounded-lg bg-slate-900 py-2 text-sm font-medium text-white disabled:opacity-50">
            {busy ? "Checking..." : "Unlock"}
          </button>
        </form>
      </main>
    );
  }

  const deps = snap.dependencies ?? [];
  const jobs = snap.jobs ?? [];
  const allOk = snap.services.every((s) => s.ok);
  const depsDown = deps.filter((d) => !d.ok);
  const t = snap.totals;
  const rt = snap.runtime;
  const events = snap.history.slice(-48).map((p) => p.events1h ?? 0);
  const builds = snap.history.slice(-48).map((p) => p.buildMs ?? 0);
  return (
    <main className="min-h-screen bg-slate-50 p-4 sm:p-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">System Status</h1>
            <p className="text-sm text-slate-500">
              VIT and VWU · updated {ago(snap.generatedAt)}{cached ? "" : " (just refreshed)"} · refreshes at most every 5 minutes
              {snap.build.commit ? ` · build ${snap.build.commit}` : ""} · {snap.build.env}
            </p>
          </div>
          <button onClick={() => void load(true)} className="rounded-lg border bg-white px-3 py-1.5 text-sm shadow-sm hover:bg-slate-50">Refresh Now</button>
        </header>

        <div role="tablist" aria-label="Status sections" className="flex gap-1 border-b">
          {([["overview", "Overview"], ["data", "Data Status"]] as const).map(([key, label]) => (
            <button
              key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
              className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === key ? "border-slate-900 text-slate-900" : "border-transparent text-slate-500 hover:text-slate-900"}`}
            >{label}</button>
          ))}
        </div>

        {tab === "data" ? <DataStatus onAuthLost={authLost} /> : (<>
        <div className={`flex items-center gap-3 rounded-xl border p-4 ${!allOk ? "border-red-200 bg-red-50" : depsDown.length ? "border-amber-200 bg-amber-50" : "border-emerald-200 bg-emerald-50"}`}>
          <Dot ok={allOk && depsDown.length === 0} />
          <span className="font-medium text-slate-900">
            {!allOk ? "One or more core services are not responding"
              : depsDown.length ? `Core services are up; ${depsDown.map((d) => d.name).join(", ")} not reachable`
              : "All systems operational"}
          </span>
        </div>

        <Section title="Core Services" note="Firebase backends this app runs on">
          <div className="grid gap-3 sm:grid-cols-3">
            {snap.services.map((s) => (
              <div key={s.name} className="rounded-lg border p-3">
                <div className="flex items-center gap-2"><Dot ok={s.ok} /><span className="font-medium text-slate-900">{s.name}</span></div>
                <div className="mt-1 text-sm text-slate-500">{s.ok ? `${s.ms} ms` : s.detail ?? "Not responding"}</div>
              </div>
            ))}
          </div>
        </Section>

        <Section title="External Services" note="Reachability only; nothing is sent to them">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {deps.map((s) => (
              <div key={s.name} className="rounded-lg border p-3">
                <div className="flex items-center gap-2"><Dot ok={s.ok} /><span className="font-medium text-slate-900">{s.name}</span></div>
                <div className="mt-1 text-sm text-slate-500">{s.ok ? `${s.ms} ms${s.detail ? ` · ${s.detail}` : ""}` : s.detail ?? "Not reachable"}</div>
              </div>
            ))}
          </div>
        </Section>

        <Section title="Uptime, Last 24 Hours">
          <UptimeBar points={snap.history} end={snap.generatedAt} />
          <div className="mt-5 grid gap-5 sm:grid-cols-3">
            <div>
              <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">Firestore Response (ms)</h3>
              <Bars values={snap.history.slice(-48).map((p) => p.firestoreMs)} label={(v) => `${v} ms`} />
            </div>
            <div>
              <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">Audit Events per Hour</h3>
              <Bars values={events} label={(v) => `${v} events`} color="bg-violet-500" />
            </div>
            <div>
              <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">Snapshot Build Time (ms)</h3>
              <Bars values={builds} label={(v) => `${v} ms`} color="bg-amber-500" />
            </div>
          </div>
        </Section>

        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile label="Colleges Shown" value={fmt(t.colleges)} sub={snap.colleges.map((c) => c.tag).join(" + ") || "None matched"} />
          <Tile label="Active Users" value={fmt(t.activeUsers)} />
          <Tile label="Students" value={fmt(t.students)} />
          <Tile label="Faculty" value={fmt(t.faculty)} />
          <Tile label="Faculty Attendance Today" value={`${fmt(t.attendancePresent)} / ${fmt(t.attendanceMarked)}`} sub="present / marked" />
          <Tile label="Leaves Awaiting HOD" value={fmt(t.leavesPending)} />
          <Tile label="Audit Events" value={fmt(t.auditEvents24h)} sub={`${fmt(t.auditEvents1h)} in the last hour`} />
          <Tile label="Snapshot Cost" value={`${fmt(snap.snapshotCost.aggregations)} counts`} sub={`+ ${fmt(snap.snapshotCost.documents)} documents · ${fmt(snap.snapshotCost.buildMs ?? 0)} ms`} />
        </section>

        <Section title="Colleges">
          {snap.colleges.length === 0 ? (
            <p className="text-sm text-amber-700">No college named VIT or VWU was found. {snap.notShown?.length ? `Colleges in the database: ${snap.notShown.join(", ")}.` : ""}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
                  <tr>{["College", "Active Users", "Students", "Faculty", "Present Today", "Leaves Pending", "Audit (24 h)", "Audit (1 h)"].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {snap.colleges.map((c) => (
                    <tr key={c.id} className="border-t">
                      <td className="px-3 py-2 font-medium text-slate-900">{c.tag} <span className="font-normal text-slate-500">{c.name}</span></td>
                      <td className="px-3 py-2">{fmt(c.activeUsers)}</td>
                      <td className="px-3 py-2">{fmt(c.students)}</td>
                      <td className="px-3 py-2">{fmt(c.faculty)}</td>
                      <td className="px-3 py-2">{fmt(c.attendanceToday.present)} / {fmt(c.attendanceToday.marked)}</td>
                      <td className="px-3 py-2">{fmt(c.leavesPending)}</td>
                      <td className="px-3 py-2">{fmt(c.auditEvents24h)}</td>
                      <td className="px-3 py-2">{fmt(c.auditEvents1h ?? 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <WhatsappSection colleges={snap.colleges.map((c) => ({ id: c.id, tag: c.tag, name: c.name }))} onAuthLost={authLost} />

        {rt && (
          <Section title="Server" note="The server instance that built this snapshot">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Tile label="Node" value={rt.node} sub={rt.platform} />
              <Tile label="Instance Uptime" value={duration(rt.uptimeSec)} sub="since this instance started" />
              <Tile label="Memory" value={`${rt.rssMb} MB`} sub={`heap ${rt.heapUsedMb} / ${rt.heapTotalMb} MB`} />
              <Tile label="Deployment" value={rt.deployedEnv} sub={[rt.region, rt.branch].filter(Boolean).join(" · ") || undefined} />
            </div>
          </Section>
        )}

        <Section title="Scheduled Jobs">
          {jobs.length === 0 ? <p className="text-sm text-slate-500">No job has reported yet.</p> : (
            <ul className="divide-y text-sm">
              {jobs.map((j) => (
                <li key={j.id} className="flex items-center justify-between py-2">
                  <span className="flex items-center gap-2"><Dot ok={j.ok} />{j.id}</span>
                  <span className="text-slate-500">last run {ago(j.lastRunAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
        </>)}
      </div>
    </main>
  );
}
