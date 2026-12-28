"use client";

import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useStudentNotices } from "@/hooks/useStudentNotices";
import { semLabel } from "@/lib/academic/format";
import { noticeKey } from "@/lib/studentNotices/rules";
import type { StudentExamCircular } from "@/lib/studentNotices/server";
import { dmy, formatDate } from "@/lib/utils";
import { api } from "./client";

/** An Exam Cell circular as a student sees it. Opening it marks it read. */
export function ExamCircularViewer({ id }: { id: string }) {
  const [circular, setCircular] = useState<StudentExamCircular | null>(null);
  const [error, setError] = useState("");
  const { unread, markRead } = useStudentNotices();
  const key = noticeKey("exam", id);
  const isNew = !!circular && unread.has(key);

  useEffect(() => {
    api<{ circular: StudentExamCircular }>(`/api/college/student/me/notices/exam/${encodeURIComponent(id)}`)
      .then((r) => setCircular(r.circular)).catch((e) => setError(e instanceof Error ? e.message : "Unable to load the circular."));
  }, [id]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- markRead is new on every render; only "opened and unread" matters
  useEffect(() => { if (isNew) void markRead([key]); }, [isNew, key]);

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!circular) return <div className="h-48 animate-shimmer rounded-xl border bg-muted" aria-busy="true" />;
  return (
    <Card>
      <CardContent className="space-y-4 p-4 sm:p-6">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{circular.kind === "NOTICE" ? "Exam Notice" : "Exam Circular"}</Badge>
            {circular.kind === "NOTICE" && <Badge variant="outline">{circular.courseName} · {semLabel(circular.semester)}</Badge>}
          </div>
          <h2 className="break-words text-lg font-semibold tracking-tight">{circular.title}</h2>
          <p className="text-xs text-muted-foreground">
            Exam Cell · published {formatDate(new Date(circular.publishedAt))}{circular.noticeDate ? ` · for ${dmy(circular.noticeDate)}` : ""}
          </p>
        </div>
        {circular.body && <p className="whitespace-pre-wrap break-words text-sm">{circular.body}</p>}
        {circular.fileUrl && (
          <Button asChild className="w-full sm:w-auto">
            <a href={circular.fileUrl} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-2 size-4" />Open File</a>
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
