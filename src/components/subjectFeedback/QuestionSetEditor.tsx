"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { toast } from "@/hooks/useToast";
import type { FeedbackQuestion, FeedbackQuestionSet } from "@/types/subjectFeedback";
import { fbApi } from "./client";

// The college's feedback questions (each rated 1-5 by students). New forms copy the list; open forms keep theirs.
export function QuestionSetEditor() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["fb-questions"], queryFn: () => fbApi<{ settings: FeedbackQuestionSet & { isDefault: boolean }; canEdit: boolean }>("/api/college/subject-feedback/settings") });
  const [list, setList] = useState<FeedbackQuestion[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (q.data) setList(q.data.settings.questions); }, [q.data]);
  const canEdit = q.data?.canEdit ?? false;
  const move = (i: number, d: number) => setList((l) => { const n = [...l]; const [x] = n.splice(i, 1); n.splice(i + d, 0, x); return n; });
  const save = async () => {
    setBusy(true);
    try {
      await fbApi("/api/college/subject-feedback/settings", "PUT", { questions: list, version: q.data?.settings.version ?? 0 });
      toast({ title: "Feedback questions saved." });
      await qc.invalidateQueries({ queryKey: ["fb-questions"] });
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setBusy(false); }
  };
  if (q.isLoading) return <div className="h-40 animate-pulse rounded-lg bg-muted" />;
  return (
    <Card><CardContent className="space-y-3 p-4">
      <p className="text-sm text-muted-foreground">Students rate every question from 1 to 5 for each subject, and may add a comment. {q.data?.settings.isDefault ? "These are the starter questions - save them, or change them first." : `Last changed by ${q.data?.settings.updatedByName ?? "-"}.`} A form already open keeps the questions it opened with.</p>
      <ol className="space-y-2">
        {list.map((item, i) => (
          <li key={item.id || `new-${i}`} className="flex items-center gap-2">
            <span className="w-6 shrink-0 text-right text-sm text-muted-foreground">{i + 1}.</span>
            <Input value={item.category ?? ""} disabled={!canEdit} maxLength={60} placeholder="Heading" aria-label={`Heading of question ${i + 1}`} className="w-36 shrink-0 sm:w-56" onChange={(e) => setList((l) => l.map((x, k) => (k === i ? { ...x, category: e.target.value } : x)))} />
            <Input value={item.text} disabled={!canEdit} maxLength={200} onChange={(e) => setList((l) => l.map((x, k) => (k === i ? { ...x, text: e.target.value } : x)))} />
            {canEdit && <>
              <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up"><ArrowUp className="h-4 w-4" /></Button>
              <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" disabled={i === list.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><ArrowDown className="h-4 w-4" /></Button>
              <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0 text-destructive" disabled={list.length === 1} onClick={() => setList((l) => l.filter((_, k) => k !== i))} aria-label="Remove"><Trash2 className="h-4 w-4" /></Button>
            </>}
          </li>
        ))}
      </ol>
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={list.length >= 20} onClick={() => setList((l) => [...l, { id: "", text: "", category: l[l.length - 1]?.category }])}><Plus className="mr-1.5 h-4 w-4" />Add Question</Button>
          <Button onClick={save} disabled={busy}>Save Questions</Button>
        </div>
      )}
    </CardContent></Card>
  );
}
