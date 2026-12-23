"use client";

import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { downloadCSV, toCSV } from "@/lib/utils/csv";

interface Row { name: string; rollNumber: string; held: number; attended: number; percentage: number }
interface ClassView { classId: string; semester: number; kind: string; subjectName: string; subjectCode: string; held: number; rows: Row[] }

// Honors / Minor attendance, shown apart from regular attendance. Renders nothing for a person with no such class.
// `view`: a student sees one table of their subjects; a faculty member sees each class's register.
export function ProgrammeAttendance({ view }: { view: "student" | "faculty" }) {
  const [classes, setClasses] = useState<ClassView[]>([]);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState("");

  useEffect(() => {
    void fetch("/api/college/programme-attendance")
      .then(async (r) => { if (!r.ok) throw new Error(); return r.json() as Promise<{ classes: ClassView[] }>; })
      .then((j) => setClasses(j.classes))
      .catch(() => setFailed(true));
  }, []);

  if (failed) return <p className="text-sm text-destructive">Unable to load Honors and Minor attendance. Reload the page.</p>;
  if (classes.length === 0) return null;

  const exportClass = (k: ClassView) => downloadCSV(
    toCSV([["Regd. No", "Name", "Classes Held", "Attended", "Percentage"], ...k.rows.map((r) => [r.rollNumber, r.name, String(r.held), String(r.attended), String(r.percentage)])]),
    `${k.kind}-${k.subjectCode}-attendance.csv`,
  );

  return (
    <Card><CardContent className="space-y-3 p-4">
      <p className="text-sm font-semibold">Honors / Minor Attendance</p>
      {view === "student" ? (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr><th className="p-2">Subject</th><th className="p-2">Type</th><th className="p-2">Held</th><th className="p-2">Attended</th><th className="p-2">%</th></tr></thead>
            <tbody className="divide-y">
              {classes.map((k) => (
                <tr key={`${k.classId}-${k.semester}`}>
                  <td className="p-2">{k.subjectName}</td><td className="p-2">{k.kind}</td>
                  <td className="p-2 tabular-nums">{k.rows[0]?.held ?? 0}</td><td className="p-2 tabular-nums">{k.rows[0]?.attended ?? 0}</td><td className="p-2 tabular-nums">{k.rows[0]?.percentage ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : classes.map((k) => {
        const key = `${k.classId}-${k.semester}`;
        return (
          <div key={key} className="rounded-md border">
            <div className="flex flex-wrap items-center justify-between gap-2 p-2">
              <span className="text-sm">{k.kind} · {k.subjectCode} {k.subjectName} · {k.rows.length} students · {k.held} classes held</span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setOpen(open === key ? "" : key)}>{open === key ? "Close" : "View"}</Button>
                <Button size="sm" variant="outline" onClick={() => exportClass(k)}>Export</Button>
              </div>
            </div>
            {open === key && (
              <div className="max-h-72 overflow-auto border-t">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr><th className="p-2">Regd. No</th><th className="p-2">Name</th><th className="p-2">Attended</th><th className="p-2">%</th></tr></thead>
                  <tbody className="divide-y">
                    {k.rows.map((r, i) => (
                      <tr key={i}><td className="p-2 font-mono">{r.rollNumber || "-"}</td><td className="p-2">{r.name}</td><td className="p-2 tabular-nums">{r.attended} / {r.held}</td><td className="p-2 tabular-nums">{r.percentage}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}
    </CardContent></Card>
  );
}
