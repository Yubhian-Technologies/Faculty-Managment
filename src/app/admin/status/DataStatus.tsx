"use client";

import { useCallback, useEffect, useState } from "react";
import type { DataStatusResult } from "@/lib/status/dataSets";

// Status page > Data Status tab: how many records of each bulk-imported kind of data each shown college holds right now.
// Loads when the tab opens and again on Refresh; the server keeps an answer 60 seconds (api/status/data).

const fmt = (n: number | null) => (n === null ? "-" : n.toLocaleString("en-IN"));
const ago = (t: number) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? `${s}s ago` : `${Math.round(s / 60)} min ago`; };

export function DataStatus({ onAuthLost }: { onAuthLost: () => void }) {
  const [data, setData] = useState<(DataStatusResult & { cachedResult?: boolean }) | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (force = false) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/status/data${force ? "?force=1" : ""}`, { cache: "no-store" });
      if (res.status === 401) { onAuthLost(); return; }
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Unable to load the data counts.");
      setData(body); setErr("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Unable to load the data counts.");
    } finally { setLoading(false); }
  }, [onAuthLost]);

  useEffect(() => { const id = setTimeout(() => void load(), 0); return () => clearTimeout(id); }, [load]);

  return (
    <section className="rounded-xl border bg-white p-4 shadow-sm">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Imported Data</h2>
          <p className="text-xs text-slate-500">
            Records held right now, counted from the database{data ? ` · ${ago(data.at)}${data.cachedResult ? "" : " (just counted)"}` : ""}
          </p>
        </div>
        <button onClick={() => void load(true)} disabled={loading} className="rounded-lg border bg-white px-3 py-1.5 text-sm shadow-sm hover:bg-slate-50 disabled:opacity-50">
          {loading ? "Counting..." : "Refresh Counts"}
        </button>
      </div>
      {err && <p className="mb-3 text-sm text-red-600">{err}</p>}
      {!data ? (
        !err && <p className="text-sm text-slate-500">Counting...</p>
      ) : data.colleges.length === 0 ? (
        <p className="text-sm text-amber-700">No college named VIT or VWU was found.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">Data</th>
                {data.colleges.map((c) => <th key={c.id} className="px-3 py-2 text-right font-medium">{c.tag}</th>)}
                <th className="px-3 py-2 text-right font-medium">Total</th>
              </tr>
            </thead>
            {data.groups.map((g) => (
              <tbody key={g.key} className="border-t">
                <tr className="bg-slate-50">
                  <td colSpan={data.colleges.length + 2} className="px-3 py-2">
                    <span className="font-medium text-slate-900">{g.label}</span>
                    <span className="ml-2 text-xs text-slate-500">Imported from {g.importedVia}</span>
                  </td>
                </tr>
                {g.rows.map((r, i) => {
                  const values = data.colleges.map((c) => r.counts[c.id] ?? null);
                  const known = values.filter((v): v is number => v !== null);
                  return (
                    <tr key={r.label} className="border-t border-slate-100">
                      <td className={`px-3 py-1.5 ${i === 0 ? "font-medium text-slate-900" : "pl-6 text-slate-600"}`}>{r.label}</td>
                      {values.map((v, k) => <td key={data.colleges[k].id} className={`px-3 py-1.5 text-right tabular-nums ${i === 0 ? "font-medium text-slate-900" : ""}`}>{fmt(v)}</td>)}
                      <td className={`px-3 py-1.5 text-right tabular-nums ${i === 0 ? "font-medium text-slate-900" : ""}`}>{known.length ? fmt(known.reduce((a, b) => a + b, 0)) : "-"}</td>
                    </tr>
                  );
                })}
              </tbody>
            ))}
          </table>
        </div>
      )}
    </section>
  );
}
