"use client";

import { use, useEffect, useState } from "react";
import { BadgeCheck, ShieldX } from "lucide-react";

// Public: the page the QR on a Student Profile opens. It confirms the profile came from the college and shows only
// what was printed at the top of it - never phone, address, family, fees or attendance.
interface Result { valid: boolean; profile?: { collegeName: string; name: string; rollNumber: string; course: string; branch: string; year: number | null; cgpa: number | null; issuedAt: string; issuedByName: string; issuedByRole: string } }
const dmy = (iso: string) => { const t = new Date(Date.parse(iso) + 5.5 * 3600_000).toISOString(); return `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)}`; };

export default function VerifyProfilePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  const [r, setR] = useState<Result | null>(null);
  useEffect(() => {
    fetch(`/api/public/student-profile-verify/${encodeURIComponent(code)}`, { cache: "no-store" }).then((x) => x.json()).then(setR).catch(() => setR({ valid: false }));
  }, [code]);
  const p = r?.profile;
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-900">
      <div className="mx-auto max-w-lg rounded-xl border bg-white p-6 shadow-sm">
        <h1 className="text-lg font-semibold">Student Profile Verification</h1>
        {!r && <p className="mt-4 text-sm text-slate-600">Checking…</p>}
        {r && !p && <div className="mt-4 flex items-start gap-3 text-red-700"><ShieldX className="h-6 w-6 shrink-0" /><p className="text-sm">No student profile was issued with this code. It may have been mistyped, or the document is not genuine.</p></div>}
        {p && (
          <>
            <div className="mt-4 flex items-center gap-2 font-medium text-emerald-700"><BadgeCheck className="h-6 w-6" />Genuine profile issued by {p.collegeName}</div>
            <dl className="mt-4 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-slate-500">Student</dt><dd className="font-medium break-words">{p.name}</dd>
              <dt className="text-slate-500">Regd. No</dt><dd>{p.rollNumber}</dd>
              <dt className="text-slate-500">Course / Branch</dt><dd className="break-words">{p.course} {p.branch}{p.year ? `, Year ${p.year}` : ""}</dd>
              <dt className="text-slate-500">CGPA (as printed)</dt><dd>{p.cgpa ?? "-"}</dd>
              <dt className="text-slate-500">Issued On</dt><dd>{dmy(p.issuedAt)}</dd>
              <dt className="text-slate-500">Issued By</dt><dd className="break-words">{p.issuedByName} ({p.issuedByRole})</dd>
            </dl>
            <p className="mt-4 text-xs text-slate-500">The figures are as on the issue date. For the latest record, contact the college.</p>
          </>
        )}
      </div>
    </main>
  );
}
