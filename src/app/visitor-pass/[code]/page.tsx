"use client";

import { use, useEffect, useState } from "react";
import QRCode from "react-qr-code";
import type { PublicVisitorPass } from "@/types/visitorPass";

// Public: the visitor's own pass, opened from the link sent to them. The QR (this page's own address) is what the
// gate and the host scan. The state comes from the server's clock, refreshed every 30 seconds; the visitor's mobile
// number is never shown.

const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const STATE: Record<PublicVisitorPass["state"], { text: string; tone: "good" | "warn" | "bad" }> = {
  VALID_NOW: { text: "Valid now - show this at the gate", tone: "good" },
  NOT_YET: { text: "Not valid yet", tone: "warn" },
  EXPIRED: { text: "Expired", tone: "bad" },
  INSIDE: { text: "Inside - show this to the person you meet", tone: "good" },
  MET: { text: "Met - show this at the gate when leaving", tone: "good" },
  LEFT: { text: "Visit over", tone: "warn" },
  CANCELLED: { text: "Cancelled", tone: "bad" },
  REVOKED: { text: "Revoked - not valid", tone: "bad" },
  PENDING: { text: "Waiting for approval", tone: "warn" },
  REJECTED: { text: "Not approved", tone: "bad" },
};
const TONE = { good: "bg-emerald-600 text-white", warn: "bg-amber-500 text-white", bad: "bg-red-600 text-white" };

export default function VisitorPassPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  const [pass, setPass] = useState<PublicVisitorPass | null>(null);
  const [error, setError] = useState("");
  const [link, setLink] = useState("");

  useEffect(() => {
    setLink(window.location.href.split("?")[0]);
    let stop = false;
    const load = () => fetch(`/api/public/visitor-pass/${encodeURIComponent(code)}`, { cache: "no-store" })
      .then(async (r) => { const d = await r.json(); if (stop) return; if (r.ok) { setPass(d.pass); setError(""); } else setError(d.error || "Visitor pass not found."); })
      .catch(() => { if (!stop) setError("Unable to load the pass. Check your internet connection."); });
    load();
    const t = setInterval(load, 30_000);
    return () => { stop = true; clearInterval(t); };
  }, [code]);

  const st = pass ? STATE[pass.state] : null;
  const live = pass && ["VALID_NOW", "INSIDE", "MET", "NOT_YET"].includes(pass.state);
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-900">
      <div className="mx-auto max-w-sm overflow-hidden rounded-2xl border bg-white shadow-sm">
        {!pass && <p className="p-6 text-center text-sm text-slate-600">{error || "Loading your pass…"}</p>}
        {pass && st && (
          <>
            <div className="bg-slate-900 px-5 py-4 text-center text-white">
              <p className="text-sm opacity-80">{pass.collegeName}</p>
              <h1 className="text-xl font-bold">Visitor Pass</h1>
            </div>
            <div className={`px-4 py-2 text-center text-sm font-semibold ${TONE[st.tone]}`}>{st.text}</div>
            <div className="space-y-4 p-5">
              {live && link && <div className="mx-auto w-fit rounded-lg border bg-white p-3"><QRCode value={link} size={220} /></div>}
              <p className="text-center font-mono text-lg font-bold tracking-wider">{pass.passNumber}</p>
              <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-sm">
                <dt className="text-slate-500">Visitor</dt><dd className="break-words font-medium">{pass.visitorName}{pass.people > 1 ? ` (+${pass.people - 1})` : ""}</dd>
                <dt className="text-slate-500">Meeting</dt><dd className="break-words">{pass.hostLabel}</dd>
                <dt className="text-slate-500">Purpose</dt><dd className="break-words">{pass.purpose}</dd>
                <dt className="text-slate-500">Date</dt><dd>{pass.validFrom === pass.validTo ? dmy(pass.validFrom) : `${dmy(pass.validFrom)} to ${dmy(pass.validTo)}`}</dd>
                <dt className="text-slate-500">Time</dt><dd>{pass.fromTime} to {pass.toTime}</dd>
              </dl>
              <p className="text-xs text-slate-500">Show this pass at the gate, to the person you meet, and again at the gate when leaving. Please keep this link private.</p>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
