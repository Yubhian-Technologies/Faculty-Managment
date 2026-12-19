"use client";

import { useCallback, useEffect, useState } from "react";
import type { StatusSnapshot } from "@/lib/status/collectStatus";

// Private status page: passcode first, then one call to /api/status/snapshot every minute. The server returns
// a stored snapshot (rebuilt at most every 5 minutes), so leaving this tab open costs one document read a minute.

const POLL_MS = 60_000;
const fmt = (n: number) => n.toLocaleString("en-IN");
const ago = (t: number | null) => {
  if (!t) return "never";
  const m = Math.round((Date.now() - t) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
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

function Latency({ points }: { points: StatusSnapshot["history"] }) {
  const last = points.slice(-48);
  const max = Math.max(1, ...last.map((p) => p.firestoreMs));
  return (
    <div className="flex h-16 items-end gap-px">
      {last.map((p) => (
        <div key={p.t} title={`${p.firestoreMs} ms`} className="flex-1 rounded-t-sm bg-sky-500" style={{ height: `${Math.max(4, (p.firestoreMs / max) * 100)}%` }} />
      ))}
    </div>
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

  const allOk = snap.services.every((s) => s.ok);
  const t = snap.totals;
  return (
    <main className="min-h-screen bg-slate-50 p-4 sm:p-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">System Status</h1>
            <p className="text-sm text-slate-500">
              Updated {ago(snap.generatedAt)}{cached ? "" : " (just refreshed)"} · refreshes at most every 5 minutes
              {snap.build.commit ? ` · build ${snap.build.commit}` : ""} · {snap.build.env}
            </p>
          </div>
          <button onClick={() => void load(true)} className="rounded-lg border bg-white px-3 py-1.5 text-sm shadow-sm hover:bg-slate-50">Refresh Now</button>
        </header>

        <div className={`flex items-center gap-3 rounded-xl border p-4 ${allOk ? "border-emerald-200 bg-emerald-50" : "border-red-200 bg-red-50"}`}>
          <Dot ok={allOk} />
          <span className="font-medium text-slate-900">{allOk ? "All systems operational" : "One or more services are not responding"}</span>
        </div>

        <section className="grid gap-3 sm:grid-cols-3">
          {snap.services.map((s) => (
            <div key={s.name} className="rounded-xl border bg-white p-4 shadow-sm">
              <div className="flex items-center gap-2"><Dot ok={s.ok} /><span className="font-medium text-slate-900">{s.name}</span></div>
              <div className="mt-1 text-sm text-slate-500">{s.ok ? `${s.ms} ms` : s.detail ?? "Not responding"}</div>
            </div>
          ))}
        </section>

        <section className="rounded-xl border bg-white p-4 shadow-sm">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">Uptime, Last 24 Hours</h2>
          <UptimeBar points={snap.history} end={snap.generatedAt} />
          <h3 className="mb-2 mt-5 text-xs font-medium uppercase tracking-wide text-slate-500">Firestore Response Time (Last 4 Hours)</h3>
          <Latency points={snap.history} />
        </section>

        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile label="Colleges" value={fmt(t.colleges)} />
          <Tile label="Active Users" value={fmt(t.activeUsers)} />
          <Tile label="Students" value={fmt(t.students)} />
          <Tile label="Faculty" value={fmt(t.faculty)} />
          <Tile label="Faculty Attendance Today" value={`${fmt(t.attendancePresent)} / ${fmt(t.attendanceMarked)}`} sub="present / marked" />
          <Tile label="Leaves Awaiting HOD" value={fmt(t.leavesPending)} />
          <Tile label="Audit Events (24 h)" value={fmt(t.auditEvents24h)} />
          <Tile label="Snapshot Cost" value={`${fmt(snap.snapshotCost.aggregations)} counts`} sub={`+ ${fmt(snap.snapshotCost.documents)} documents per refresh`} />
        </section>

        <section className="overflow-x-auto rounded-xl border bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>{["College", "Active Users", "Students", "Faculty", "Present Today", "Leaves Pending", "Audit (24 h)"].map((h) => <th key={h} className="px-4 py-2 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody>
              {snap.colleges.map((c) => (
                <tr key={c.id} className="border-t">
                  <td className="px-4 py-2 font-medium text-slate-900">{c.name}</td>
                  <td className="px-4 py-2">{fmt(c.activeUsers)}</td>
                  <td className="px-4 py-2">{fmt(c.students)}</td>
                  <td className="px-4 py-2">{fmt(c.faculty)}</td>
                  <td className="px-4 py-2">{fmt(c.attendanceToday.present)} / {fmt(c.attendanceToday.marked)}</td>
                  <td className="px-4 py-2">{fmt(c.leavesPending)}</td>
                  <td className="px-4 py-2">{fmt(c.auditEvents24h)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="rounded-xl border bg-white p-4 shadow-sm">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">Scheduled Jobs</h2>
          {snap.jobs.length === 0 ? <p className="text-sm text-slate-500">No job has reported yet.</p> : (
            <ul className="divide-y text-sm">
              {snap.jobs.map((j) => (
                <li key={j.id} className="flex items-center justify-between py-2">
                  <span className="flex items-center gap-2"><Dot ok={j.ok} />{j.id}</span>
                  <span className="text-slate-500">last run {ago(j.lastRunAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}
