"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { FileText, Megaphone, Mail, Plus, Shapes } from "lucide-react";
import { toast } from "@/hooks/useToast";
import { formatDate } from "@/lib/utils";
import { isSenderOf } from "@/lib/officialDocuments/roles";
import { kindName, DOCUMENT_STATUS_LABELS, type DocumentKind, type DocumentStatus, type OfficialDocument } from "@/types/officialDocument";
import { DocumentEditor } from "./DocumentEditor";
import { DocumentPreview } from "./DocumentPreview";
import { downloadDocumentPdf } from "./downloadDocument";
import { api, draftFrom, emptyDraft, post, type DraftDocument } from "./client";

const STATUS_TONE: Record<DocumentStatus, string> = {
  DRAFT: "bg-slate-100 text-slate-700", PENDING_APPROVAL: "bg-amber-100 text-amber-800", RETURNED: "bg-red-100 text-red-700",
  APPROVED: "bg-blue-100 text-blue-700", PUBLISHED: "bg-green-100 text-green-700", WITHDRAWN: "bg-slate-200 text-slate-600",
};
const NEW_TILES: { kind: DocumentKind; label: string; hint: string; icon: typeof FileText; tone: string }[] = [
  { kind: "CIRCULAR", label: "Circular", hint: "An instruction for many people", icon: FileText, tone: "bg-blue-50 text-blue-600" },
  { kind: "NOTICE", label: "Notice", hint: "A short public announcement", icon: Megaphone, tone: "bg-emerald-50 text-emerald-600" },
  { kind: "LETTER", label: "Letter", hint: "Addressed to a person or office", icon: Mail, tone: "bg-violet-50 text-violet-600" },
  { kind: "OTHER", label: "Other", hint: "Memo, order or any type you name", icon: Shapes, tone: "bg-amber-50 text-amber-600" },
];

const TABS: { key: "ALL" | DocumentStatus; label: string }[] = [
  { key: "ALL", label: "All" }, { key: "PENDING_APPROVAL", label: "Waiting for Approval" }, { key: "DRAFT", label: "Drafts" },
  { key: "RETURNED", label: "Returned" }, { key: "APPROVED", label: "Approved" }, { key: "PUBLISHED", label: "Published" },
];

/** The College Office's (and Principal's) workspace: compose, send for approval, approve, publish, withdraw. */
export default function DocumentsAdmin() {
  // What the server says this person may do: the College Office writes; the sender chosen on a document approves, changes and publishes it.
  const [can, setCan] = useState<{ write: boolean; approve: boolean; senderRoles: string[] }>({ write: false, approve: false, senderRoles: [] });
  const canWrite = can.write;
  const [docs, setDocs] = useState<OfficialDocument[]>([]);
  const [tab, setTab] = useState<"ALL" | DocumentStatus>("ALL");
  const [editing, setEditing] = useState<DraftDocument | null>(null);
  const [open, setOpen] = useState<OfficialDocument | null>(null);
  const [remarks, setRemarks] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const firstLoad = useRef(false);

  const load = useCallback(async (): Promise<OfficialDocument[]> => {
    setLoading(true);
    let list: OfficialDocument[] = [];
    try {
      const r = await api<{ documents: OfficialDocument[]; can?: { write: boolean; approve: boolean; senderRoles: string[] } }>("/api/college/official-documents");
      setDocs(r.documents);
      list = r.documents;
      if (r.can) { setCan(r.can); if (!firstLoad.current && r.can.approve && !r.can.write) setTab("PENDING_APPROVAL"); firstLoad.current = true; }
    }
    catch (e) { toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to load the documents." }); }
    finally { setLoading(false); }
    return list;
  }, []);
  useEffect(() => { void load(); }, [load]);

  // The list holds summaries; a document is fetched in full (content, history) when it is opened.
  async function openFull(id: string) {
    try { setOpen((await api<{ document: OfficialDocument }>(`/api/college/official-documents/${id}`)).document); }
    catch (e) { toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to open the document." }); }
  }

  async function act(doc: OfficialDocument, action: string, needRemarks = false) {
    if (needRemarks && remarks.trim().length < 3) { toast({ variant: "destructive", title: "Enter the reason first." }); return; }
    setBusy(true);
    try {
      const r = await post<{ document: OfficialDocument }>(`/api/college/official-documents/${doc.id}/action`, { action, remarks, version: doc.version });
      toast({ variant: "success", title: action === "PUBLISH" ? `Document published as ${r.document.refNo}.` : "Document updated." });
      setRemarks(""); setOpen(r.document); await load();
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to update the document." });
      // The document may have changed under the person: show the current version, not the one they were looking at.
      await load();
      await openFull(doc.id);
    }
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
    const mySender = isSenderOf(open, can.senderRoles); // this person is the sender of this document // this person is the sender of this document
    const waiting = open.status === "PENDING_APPROVAL";
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={() => setOpen(null)}>Back to List</Button>
          <Badge className={STATUS_TONE[open.status]}>{DOCUMENT_STATUS_LABELS[open.status]}</Badge>
          <span className="text-sm text-muted-foreground">{kindName(open)} · prepared by {open.createdByName} · sender {open.signatory.name || "-"} ({open.signatory.designation}){open.refNo ? ` · ${open.refNo}` : ""}</span>
        </div>
        {open.status === "PUBLISHED" && open.publishedByName && (
          <Card className="border-green-200 bg-green-50/60"><CardContent className="pt-4 text-sm"><b>Published</b> by {open.publishedByName}{open.publishedAt ? ` on ${formatDate(new Date(String(open.publishedAt)))}` : ""}.</CardContent></Card>
        )}
        {(waiting || open.status === "APPROVED") && open.senderEdit && (
          <Card className="border-amber-200 bg-amber-50/70"><CardContent className="pt-4 text-sm"><b>{open.senderEdit.byName} (sender) changed this document</b> on {formatDate(new Date(String(open.senderEdit.at)))}: {open.senderEdit.changes.join(", ")}.</CardContent></Card>
        )}
        {open.status === "WITHDRAWN" && open.withdrawnReason && (
          <Card className="border-slate-200 bg-slate-50"><CardContent className="pt-4 text-sm"><b>Withdrawn:</b> {open.withdrawnReason}</CardContent></Card>
        )}
        {canWrite && open.status === "PUBLISHED" && (
          <Card><CardContent className="space-y-3 pt-4">
            <p className="text-sm font-medium">Withdraw this document</p>
            <Textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Reason for withdrawing (recipients are told)" />
            <Button variant="outline" disabled={busy} onClick={() => window.confirm("Withdraw this document? Recipients will be told and will no longer see it.") && act(open, "WITHDRAW", true)}>Withdraw</Button>
          </CardContent></Card>
        )}
        {open.status === "RETURNED" && open.decisionRemarks && <Card><CardContent className="pt-4 text-sm"><b>Returned by {open.decidedByName}:</b> {open.decisionRemarks}</CardContent></Card>}
        <div className="flex flex-wrap gap-2">
          {canEdit && <Button variant="outline" onClick={() => setEditing(draftFrom(open))}>Edit</Button>}
          {canEdit && <Button disabled={busy} onClick={() => act(open, "SUBMIT")}>Send for Approval</Button>}
          {canEdit && <Button variant="ghost" className="text-destructive" onClick={() => remove(open)}>Delete</Button>}
          {canWrite && open.status === "PENDING_APPROVAL" && <Button variant="outline" disabled={busy} onClick={() => act(open, "WITHDRAW_FROM_APPROVAL")}>Take Back to Draft</Button>}
          {waiting && mySender && <Button variant="outline" onClick={() => setEditing(draftFrom(open))}>Edit</Button>}
          {(canWrite || mySender) && open.status === "APPROVED" && <Button variant="outline" disabled={busy} onClick={() => window.confirm("Take this approved document back for changes? It will need to be approved again.") && act(open, "WITHDRAW_FROM_APPROVAL")}>Take Back for Changes</Button>}
          {(canWrite || mySender) && open.status === "APPROVED" && <Button disabled={busy} onClick={() => act(open, "PUBLISH")}>Publish</Button>}
          {canWrite && (open.status === "PUBLISHED" || open.status === "WITHDRAWN") && <Button variant="outline" onClick={() => setEditing({ ...draftFrom(open), id: undefined, version: undefined, status: undefined, refNo: "", copyOf: open.id })}>Make a Corrected Copy</Button>}
          <Button variant="outline" onClick={() => downloadDocumentPdf(open)}>Download PDF</Button>
        </div>
        {waiting && mySender && (
          <Card><CardContent className="space-y-3 pt-4">
            <p className="text-sm font-medium">This document is waiting for your decision as its sender.</p>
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
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {NEW_TILES.map((t) => (
            <button
              key={t.kind}
              type="button"
              onClick={() => setEditing(emptyDraft(t.kind))}
              className="group flex items-center gap-3 rounded-xl border bg-card p-3.5 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md"
            >
              <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ${t.tone}`}><t.icon className="h-5 w-5" /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">New {t.label}</span>
              </span>
              <Plus className="h-4 w-4 text-muted-foreground transition group-hover:text-primary" />
            </button>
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
            <button key={d.id} onClick={() => void openFull(d.id)} className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left hover:bg-muted/50">
              <Badge variant="outline">{kindName(d)}</Badge>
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
