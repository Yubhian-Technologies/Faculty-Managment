"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useStudentNotices } from "@/hooks/useStudentNotices";
import { noticeHref, noticeKey } from "@/lib/studentNotices/rules";
import type { StudentExamCircular } from "@/lib/studentNotices/server";
import { cn, formatDate } from "@/lib/utils";
import { kindName, type OfficialDocument } from "@/types/officialDocument";
import { api } from "./client";
import DocumentsAdmin from "./DocumentsAdmin";
import { PageHeader } from "@/components/shared/PageHeader";

interface Inbox { documents: OfficialDocument[]; examCirculars?: StudentExamCircular[]; can?: { senderRoles?: string[] } }
interface Row { key: string; href: string; label: string; title: string; meta: string; publishedAt: string }

function rowsOf(r: Inbox): Row[] {
  const docs = r.documents.map((d): Row => ({
    key: noticeKey("doc", d.id), href: noticeHref("doc", d.id), label: kindName(d), title: d.title, meta: `${d.refNo} · ${formatDate(new Date(d.date))}`, publishedAt: String(d.publishedAt ?? d.createdAt ?? ""),
  }));
  if (!r.examCirculars?.length) return docs; // already in the server's order
  const exam = r.examCirculars.map((c): Row => ({
    key: noticeKey("exam", c.id), href: noticeHref("exam", c.id), label: c.kind === "NOTICE" ? "Exam Notice" : "Exam Circular", title: c.title, meta: `Exam Cell · ${formatDate(new Date(c.publishedAt))}`, publishedAt: c.publishedAt,
  }));
  return [...docs, ...exam].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}

export function DocumentInbox() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [isSender, setIsSender] = useState(false); // holds a leadership role documents are sent by: gets the full workspace
  const { isStudent, unread, unreadCount, markRead } = useStudentNotices();
  useEffect(() => { api<Inbox>("/api/college/official-documents?status=PUBLISHED").then((r) => { setRows(rowsOf(r)); setIsSender(Boolean(r.can?.senderRoles?.length)); }).catch((e) => setError(e instanceof Error ? e.message : "Unable to load the documents.")); }, []);
  // DocumentsAdmin has its own "Circulars" header, so this one is only for the plain inbox.
  if (isSender) return <DocumentsAdmin />;
  const header = <PageHeader title="Circulars and Notices" description="Circulars, notices and letters sent to you." />;
  const note = error ? <p className="text-sm text-destructive">{error}</p>
    : !rows ? <p className="text-sm text-muted-foreground">Loading documents...</p>
    : rows.length === 0 ? <p className="text-sm text-muted-foreground">No documents have been sent to you.</p>
    : null;
  if (note || !rows) return <>{header}{note}</>;
  return (
    <>
    {header}
    <div className="space-y-3">
      {isStudent && (
        <div className="flex min-h-10 flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">{unreadCount > 0 ? `${unreadCount} unread` : "All read"}</p>
          {unreadCount > 0 && (
            <Button variant="outline" onClick={() => void markRead([...unread])}><CheckCheck className="mr-2 size-4" />Mark All Read</Button>
          )}
        </div>
      )}
      <div className="divide-y rounded-md border">
        {rows.map((d) => {
          const isNew = unread.has(d.key);
          return (
            <Link key={d.key} href={d.href} className={cn("flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-muted/50", isNew && "bg-primary/5")}>
              <Badge variant="outline">{d.label}</Badge>
              <span className={cn("min-w-0 flex-1 truncate", isNew ? "font-semibold" : isStudent ? "font-normal text-muted-foreground" : "font-medium")} title={d.title}>{d.title}</span>
              {isNew && <Badge variant="outline" className="border-primary/20 bg-primary/10 text-primary">New</Badge>}
              <span className="text-xs text-muted-foreground">{d.meta}</span>
            </Link>
          );
        })}
      </div>
    </div>
    </>
  );
}
