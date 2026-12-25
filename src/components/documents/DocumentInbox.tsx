"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/utils";
import { kindName, type OfficialDocument } from "@/types/officialDocument";
import { api } from "./client";
import DocumentsAdmin from "./DocumentsAdmin";

export function DocumentInbox() {
  const [docs, setDocs] = useState<OfficialDocument[] | null>(null);
  const [error, setError] = useState("");
  const [isSender, setIsSender] = useState(false); // holds a leadership role documents are sent by: gets the full workspace
  useEffect(() => { api<{ documents: OfficialDocument[]; can?: { senderRoles?: string[] } }>("/api/college/official-documents?status=PUBLISHED").then((r) => { setDocs(r.documents); setIsSender(Boolean(r.can?.senderRoles?.length)); }).catch((e) => setError(e instanceof Error ? e.message : "Unable to load the documents.")); }, []);
  if (isSender) return <DocumentsAdmin />;
  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!docs) return <p className="text-sm text-muted-foreground">Loading documents...</p>;
  if (docs.length === 0) return <p className="text-sm text-muted-foreground">No documents have been sent to you.</p>;
  return (
    <div className="divide-y rounded-md border">
      {docs.map((d) => (
        <Link key={d.id} href={`/documents/${d.id}`} className="flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-muted/50">
          <Badge variant="outline">{kindName(d)}</Badge>
          <span className="min-w-0 flex-1 truncate font-medium">{d.title}</span>
          <span className="text-xs text-muted-foreground">{d.refNo} · {formatDate(new Date(d.date))}</span>
        </Link>
      ))}
    </div>
  );
}
