"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { formatDate } from "@/lib/utils";
import { DOCUMENT_KIND_LABELS, DOCUMENT_STATUS_LABELS, type DocumentKind, type DocumentStatus, type OfficialDocument } from "@/types/officialDocument";
import { DocumentEditor } from "./DocumentEditor";
import { DocumentPreview } from "./DocumentPreview";
import { downloadDocumentPdf } from "./downloadDocument";
import { api, draftFrom, emptyDraft, post, type DraftDocument } from "./client";

const STATUS_TONE: Record<DocumentStatus, string> = {
  DRAFT: "bg-slate-100 text-slate-700", PENDING_APPROVAL: "bg-amber-100 text-amber-800", RETURNED: "bg-red-100 text-red-700",
  APPROVED: "bg-blue-100 text-blue-700", PUBLISHED: "bg-green-100 text-green-700", WITHDRAWN: "bg-slate-200 text-slate-600",
};
const TABS: { key: "ALL" | DocumentStatus; label: string }[] = [
  { key: "ALL", label: "All" }, { key: "PENDING_APPROVAL", label: "Waiting for Approval" }, { key: "DRAFT", label: "Drafts" },
  { key: "RETURNED", label: "Returned" }, { key: "APPROVED", label: "Approved" }, { key: "PUBLISHED", label: "Published" },
];

/** The College Office's (and Principal's) workspace: compose, send for approval, approve, publish, withdraw. */
export default function DocumentsAdmin() {
  // What the server says this person may do: only the College Office (and a College Admin, who holds that side) writes; the Principal and Vice Principal approve.
  const [can, setCan] = useState({ write: false, approve: false });
  const canWrite = can.write, isApprover = can.approve;
  const [docs, setDocs] = useState<OfficialDocument[]>([]);
  const [tab, setTab] = useState<"ALL" | DocumentStatus>("ALL");
  const [editing, setEditing] = useState<DraftDocument | null>(null);
  const [open, setOpen] = useState<OfficialDocument | null>(null);
  const [remarks, setRemarks] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const firstLoad = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api<{ documents: OfficialDocument[]; can?: { write: boolean; approve: boolean } }>("/api/college/official-documents");
      setDocs(r.documents);
      if (r.can) { setCan(r.can); if (!firstLoad.current && r.can.approve && !r.can.write) setTab("PENDING_APPROVAL"); firstLoad.current = true; }
    }
    catch (e) { toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to load the documents." }); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function act(doc: OfficialDocument, action: string, needRemarks = false) {
    if (needRemarks && remarks.trim().length < 3) { toast({ variant: "destructive", title: "Enter the reason first." }); return; }
    setBusy(true);
    try {
      const r = await post<{ document: OfficialDocument }>(`/api/college/official-documents/${doc.id}/action`, { action, remarks });
      toast({ variant: "success", title: action === "PUBLISH" ? `Document published as ${r.document.refNo}.` : "Document updated." });
      setRemarks(""); setOpen(r.document); await load();
    } catch (e) { toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to update the document." }); }
    finally { setBusy(false); }
  }
  async function remove(doc: OfficialDocument) {
    if (!window.confirm(`Delete "${doc.title}"? This cannot be undone.`)) return;
    try { await api(`/api/college/official-documents/${doc.id}`, { method: "DELETE" }); setOpen(null); await load(); toast({ variant: "success", title: "Document deleted." }); }
    catch (e) { toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to delete the document." }); }
  }

  if (editing) {
    return <DocumentEditor initial={editing} onCancel={() => setEditing(null)} onSaved={(doc) => { setEditing(null); setOpen(doc); void load(); }} />;
  }

  const shown = docs.filter((d) => tab === "ALL" || d.status === tab);

  if (open) {
    const canEdit = canWrite && (open.status === "DRAFT" || open.status === "RETURNED");
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={() => setOpen(null)}>Back to List</Button>
          <Badge className={STATUS_TONE[open.status]}>{DOCUMENT_STATUS_LABELS[open.status]}</Badge>
          <span className="text-sm text-muted-foreground">{DOCUMENT_KIND_LABELS[open.kind]} · by {open.createdByName}{open.refNo ? ` · ${open.refNo}` : ""}</span>
        </div>
        {open.status === "RETURNED" && open.decisionRemarks && <Card><CardContent className="pt-4 text-sm"><b>Returned by {open.decidedByName}:</b> {open.decisionRemarks}</CardContent></Card>}
        <div className="flex flex-wrap gap-2">
          {canEdit && <Button variant="outline" onClick={() => setEditing(draftFrom(open))}>Edit</Button>}
          {canEdit && <Button disabled={busy} onClick={() => act(open, "SUBMIT")}>Send for Approval</Button>}
          {canEdit && <Button variant="ghost" className="text-destructive" onClick={() => remove(open)}>Delete</Button>}
          {canWrite && open.status === "PENDING_APPROVAL" && <Button variant="outline" disabled={busy} onClick={() => act(open, "WITHDRAW_FROM_APPROVAL")}>Take Back to Draft</Button>}
          {canWrite && open.status === "APPROVED" && <Button disabled={busy} onClick={() => act(open, "PUBLISH")}>Publish</Button>}
          {canWrite && open.status === "PUBLISHED" && <Button variant="outline" disabled={busy} onClick={() => window.confirm("Withdraw this document? Recipients will no longer see it.") && act(open, "WITHDRAW")}>Withdraw</Button>}
          <Button variant="outline" onClick={() => downloadDocumentPdf(open)}>Download PDF</Button>
        </div>
        {open.status === "PENDING_APPROVAL" && isApprover && (
          <Card><CardContent className="space-y-3 pt-4">
            <Textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Remarks (needed to return the document)" />
            <div className="flex gap-2">
              <Button disabled={busy} onClick={() => act(open, "APPROVE")}>Approve</Button>
              <Button variant="outline" disabled={busy} onClick={() => act(open, "RETURN", true)}>Return With Remarks</Button>
            </div>
          </CardContent></Card>
        )}
        <DocumentPreview doc={open} />
        {open.history.length > 0 && (
          <Card><CardContent className="pt-4 text-sm">
            <p className="mb-2 font-medium">History</p>
            <ul className="space-y-1 text-muted-foreground">{[...open.history].reverse().map((h, i) => <li key={i}>{formatDate(new Date(String(h.at)))} · {h.byName} · {h.action.replace(/_/g, " ").toLowerCase()}{h.remarks ? ` - ${h.remarks}` : ""}</li>)}</ul>
          </CardContent></Card>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {canWrite && (
        <div className="flex flex-wrap items-center gap-2">
          {(["CIRCULAR", "NOTICE", "LETTER"] as DocumentKind[]).map((k) => (
            <Button key={k} onClick={() => setEditing(emptyDraft(k))}>New {DOCUMENT_KIND_LABELS[k]}</Button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        {TABS.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)} className={`rounded-full border px-3 py-1 text-sm ${tab === t.key ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}>
            {t.label}{t.key !== "ALL" ? ` (${docs.filter((d) => d.status === t.key).length})` : ` (${docs.length})`}
          </button>
        ))}
      </div>
      {loading ? <p className="text-sm text-muted-foreground">Loading documents...</p> : shown.length === 0 ? <p className="text-sm text-muted-foreground">No documents here.</p> : (
        <div className="divide-y rounded-md border">
          {shown.map((d) => (
            <button key={d.id} onClick={() => setOpen(d)} className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left hover:bg-muted/50">
              <Badge variant="outline">{DOCUMENT_KIND_LABELS[d.kind]}</Badge>
              <span className="min-w-0 flex-1 truncate font-medium">{d.title}</span>
              <span className="text-xs text-muted-foreground">{d.refNo || "No Ref. No. yet"} · {formatDate(new Date(d.date))} · {d.createdByName}</span>
              <Badge className={STATUS_TONE[d.status]}>{DOCUMENT_STATUS_LABELS[d.status]}</Badge>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
