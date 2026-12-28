"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/store/authStore";
import type { OfficialDocument } from "@/types/officialDocument";
import { DocumentPreview } from "./DocumentPreview";
import { downloadDocumentPdf } from "./downloadDocument";
import { useStudentNotices } from "@/hooks/useStudentNotices";
import { noticeKey } from "@/lib/studentNotices/rules";
import { api } from "./client";

export function DocumentViewer({ id }: { id: string }) {
  const [doc, setDoc] = useState<OfficialDocument | null>(null);
  const [error, setError] = useState("");
  const role = useAuthStore((s) => s.user?.role);
  // Students read the document on screen only: no Print and no Download PDF.
  const isStudent = role === "STUDENT" || role === "CLASS_LEADER";
  useEffect(() => { api<{ document: OfficialDocument }>(`/api/college/official-documents/${id}`).then((r) => setDoc(r.document)).catch((e) => setError(e instanceof Error ? e.message : "Unable to load the document.")); }, [id]);
  // Opening it marks it read (students; for anyone else nothing is unread and nothing is sent).
  const { unread, markRead } = useStudentNotices();
  const key = noticeKey("doc", id);
  const isNew = !!doc && unread.has(key);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- markRead is new on every render; only "opened and unread" matters
  useEffect(() => { if (isNew) void markRead([key]); }, [isNew, key]);
  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!doc) return <p className="text-sm text-muted-foreground">Loading document...</p>;
  return (
    <div className="space-y-4">
      {!isStudent && (
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => downloadDocumentPdf(doc)}>Download PDF</Button>
          <Button variant="outline" onClick={() => window.print()}>Print</Button>
        </div>
      )}
      <DocumentPreview doc={doc} />
    </div>
  );
}
