"use client";

import { useEffect, useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { DownloadProfileButton } from "./DownloadProfileButton";

// T&P / Placement Department > Student Profiles: find a student by Regd. No or name and download their profile.
interface Hit { id: string; name: string; rollNumber: string; department: string; year: number | null; section: string; status: string; photoUrl: string | null }
const roman = (n: number | null) => (n ? ["", "I", "II", "III", "IV", "V", "VI"][n] ?? String(n) : "");

export function StudentProfilesSearch() {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const t = q.trim();
    if (t.length < 3) { setHits(null); return; }
    const timer = setTimeout(() => {
      fetch(`/api/college/students/profile-search?q=${encodeURIComponent(t)}`)
        .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error); setHits(d.students); setError(""); })
        .catch((e) => setError((e as Error).message || "Unable to search."));
    }, 350);
    return () => clearTimeout(timer);
  }, [q]);
  return (
    <div className="space-y-5">
      <PageHeader title="Student Profiles" description="Select a student by Regd. No or name and download their full profile (results, attendance, records) as a PDF with a QR to verify it." />
      <Card><CardContent className="space-y-3 p-4">
        <Input autoFocus placeholder="Regd. No or name (at least 3 characters)" value={q} onChange={(e) => setQ(e.target.value)} />
        {error && <p className="text-sm text-destructive">{error}</p>}
        {hits && hits.length === 0 && <p className="text-sm text-muted-foreground">No student matches. Type the full Regd. No, or the start of the name.</p>}
        {hits && hits.length > 0 && (
          <ul className="divide-y rounded-md border">
            {hits.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0 break-words"><span className="font-medium">{h.name}</span> <span className="text-muted-foreground">{h.rollNumber} · {h.department} · {roman(h.year)}{h.section ? ` / ${h.section}` : ""}</span></span>
                <DownloadProfileButton studentId={h.id} />
              </li>
            ))}
          </ul>
        )}
      </CardContent></Card>
    </div>
  );
}
