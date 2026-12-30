"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, EyeOff, MessageSquare, Star, UserRound } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { dmy } from "@/lib/utils";
import { cn } from "@/lib/utils";
import type { StudentFormView } from "@/lib/subjectFeedback/server";
import { fbApi } from "./client";

// Student > Feedback: each open form for their section, one card per subject; every question rated 1-5, an
// optional comment, Submit once.
export function StudentFeedback() {
  const q = useQuery({ queryKey: ["student-feedback"], queryFn: () => fbApi<{ forms: StudentFormView[] }>("/api/college/subject-feedback/student") });
  return (
    <div className="space-y-6">
      <PageHeader title="Feedback" description="Rate your subjects and the faculty who teach them. You can submit feedback for each subject only once." />
      {q.isLoading ? <div className="h-40 animate-pulse rounded-lg bg-muted" />
        : q.isError ? <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">{(q.error as Error).message}</p>
        : (q.data?.forms ?? []).length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-2xl border bg-card p-10 text-center">
            <MessageSquare className="h-8 w-8 text-muted-foreground" />
            <p className="font-semibold">No feedback open now</p>
            <p className="text-sm text-muted-foreground">When your HOD, faculty or Principal opens feedback for your subjects, it appears here.</p>
          </div>
        ) : q.data!.forms.map((f) => (
          <section key={f.formId} className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold">{f.title}</h2>
                <p className="text-xs text-muted-foreground">Open until {dmy(f.closesOn)} · {f.subjects.filter((s) => s.submitted).length} of {f.subjects.length} given</p>
              </div>
              <span className={cn("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium", f.anonymous ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900")}>
                {f.anonymous ? <><EyeOff className="h-3.5 w-3.5" />Anonymous - your name is not shown</> : <><UserRound className="h-3.5 w-3.5" />Named - your faculty sees your name and Regd. No</>}
              </span>
            </div>
            {f.subjects.map((s) => <SubjectCard key={s.assignmentId} form={f} subject={s} />)}
          </section>
        ))}
    </div>
  );
}

function SubjectCard({ form, subject }: { form: StudentFormView; subject: StudentFormView["subjects"][number] }) {
  const qc = useQueryClient();
  const [ratings, setRatings] = useState<Record<string, number>>({});
  const [comment, setComment] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const complete = form.questions.every((q) => ratings[q.id]);
  const submit = async () => {
    setBusy(true);
    try {
      await fbApi("/api/college/subject-feedback/student", "POST", { formId: form.formId, assignmentId: subject.assignmentId, ratings, comment });
      toast({ title: "Feedback submitted." });
      await qc.invalidateQueries({ queryKey: ["student-feedback"] });
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setBusy(false); }
  };
  return (
    <Card><CardContent className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold break-words">{subject.subjectName}{subject.subjectCode ? <span className="font-normal text-muted-foreground"> ({subject.subjectCode})</span> : null}</p>
          <p className="text-sm text-muted-foreground break-words">{subject.facultyName}</p>
        </div>
        {subject.submitted
          ? <span className="inline-flex items-center gap-1 text-sm font-medium text-emerald-700"><CheckCircle2 className="h-4 w-4" />Submitted</span>
          : !open && <Button size="sm" onClick={() => setOpen(true)}>Give Feedback</Button>}
      </div>
      {!subject.submitted && open && (
        <div className="space-y-3 border-t pt-3">
          {form.questions.map((q, i) => (
            <div key={q.id} className="space-y-1.5">
            {q.category && q.category !== form.questions[i - 1]?.category && <p className="pt-2 text-sm font-semibold">{q.category}</p>}
            <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm">{i + 1}. {q.text}</p>
              <div className="flex shrink-0 gap-1" role="radiogroup" aria-label={q.text}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} type="button" role="radio" aria-checked={ratings[q.id] === n} aria-label={`${n} of 5`}
                    onClick={() => setRatings((r) => ({ ...r, [q.id]: n }))} className="rounded p-0.5">
                    <Star className={cn("h-6 w-6", (ratings[q.id] ?? 0) >= n ? "fill-amber-400 text-amber-400" : "text-muted-foreground/40")} />
                  </button>
                ))}
              </div>
            </div>
            </div>
          ))}
          <Textarea rows={2} maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Any comment for this subject (optional)" />
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={submit} disabled={!complete || busy}>Submit</Button>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            {!complete && <span className="text-xs text-muted-foreground">Rate every question to submit.</span>}
          </div>
        </div>
      )}
    </CardContent></Card>
  );
}
