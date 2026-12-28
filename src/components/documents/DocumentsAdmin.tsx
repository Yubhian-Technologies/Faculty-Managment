"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { FileText, Inbox, Megaphone, Mail, Plus, Send, Shapes } from "lucide-react";
import { toast } from "@/hooks/useToast";
import { formatDate } from "@/lib/utils";
import { AUTHOR_LABELS, authorRoleOfDocument, isAuthorOf, isSenderOf, type DocumentAuthorRole } from "@/lib/officialDocuments/roles";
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

type Can = { write: boolean; approve: boolean; senderRoles: string[]; authorRole?: DocumentAuthorRole | null; departments?: string[] };

/** The workspace of the College Office, the Exam Cell and every HOD (compose, send for approval, publish, withdraw - each their own documents) and of the Principal / sender (approve). */
export default function DocumentsAdmin() {
  // What the server says this person may do: the author sides write; the sender chosen on a document approves, changes and publishes it.
  const [can, setCan] = useState<Can>({ write: false, approve: false, senderRoles: [] });
  const canWrite = can.write;
  // The Exam Cell and HODs both receive and send: their page splits into Received and Sent. (The Principal, VP and College Office see every document in one list.)
  const [all, setAll] = useState(true);
  const [box, setBox] = useState<"RECEIVED" | "SENT">("RECEIVED");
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
      const r = await api<{ documents: OfficialDocument[]; all?: boolean; can?: Can }>("/api/college/official-documents");
      setDocs(r.documents);
      setAll(r.all !== false);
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

  const split = !all && can.write;
  const isMine = (d: OfficialDocument) => !!can.authorRole && isAuthorOf(d, [can.authorRole], can.departments);
  const sent = split ? docs.filter(isMine) : docs;
  const received = split ? docs.filter((d) => !isMine(d)) : [];
  const inReceived = split && box === "RECEIVED";
  const base = split ? (inReceived ? received : sent) : docs;
  const shown = base.filter((d) => tab === "ALL" || d.status === tab);

  if (open) {
    // Writing is per document: the College Office's, the Exam Cell's, or the HOD's own department's.
    const mine = !!can.authorRole && isAuthorOf(open, [can.authorRole], can.departments);
    const canEdit = mine && (open.status === "DRAFT" || open.status === "RETURNED");
    const mySender = isSenderOf(open, can.senderRoles); // this person is the sender of this document // this person is the sender of this document
    const waiting = open.status === "PENDING_APPROVAL";
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={() => setOpen(null)}>Back to List</Button>
          <Badge className={STATUS_TONE[open.status]}>{DOCUMENT_STATUS_LABELS[open.status]}</Badge>
          <span className="text-sm text-muted-foreground">{kindName(open)} · prepared by {open.createdByName} ({AUTHOR_LABELS[authorRoleOfDocument(open)]}{open.authorDepartment ? `, ${open.authorDepartment}` : ""}) · sender {open.signatory.name || "-"} ({open.signatory.designation}){open.refNo ? ` · ${open.refNo}` : ""}</span>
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
        {mine && open.status === "PUBLISHED" && (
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
          {mine && open.status === "PENDING_APPROVAL" && <Button variant="outline" disabled={busy} onClick={() => act(open, "WITHDRAW_FROM_APPROVAL")}>Take Back to Draft</Button>}
          {waiting && mySender && <Button variant="outline" onClick={() => setEditing(draftFrom(open))}>Edit</Button>}
          {(mine || mySender) && open.status === "APPROVED" && <Button variant="outline" disabled={busy} onClick={() => window.confirm("Take this approved document back for changes? It will need to be approved again.") && act(open, "WITHDRAW_FROM_APPROVAL")}>Take Back for Changes</Button>}
          {(mine || mySender) && open.status === "APPROVED" && <Button disabled={busy} onClick={() => act(open, "PUBLISH")}>Publish</Button>}
          {mine && (open.status === "PUBLISHED" || open.status === "WITHDRAWN") && <Button variant="outline" onClick={() => setEditing({ ...draftFrom(open), id: undefined, version: undefined, status: undefined, refNo: "", copyOf: open.id })}>Make a Corrected Copy</Button>}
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

  const BOXES: { key: "RECEIVED" | "SENT"; label: string; hint: string; icon: typeof Inbox; count: number }[] = [
    { key: "RECEIVED", label: "Received", hint: "Published to you", icon: Inbox, count: received.length },
    { key: "SENT", label: "Sent", hint: "Written by you", icon: Send, count: sent.length },
  ];

  return (
    <div className="space-y-5">
      {split && (
        <div className="grid grid-cols-2 gap-1 rounded-xl border bg-muted/40 p-1 sm:max-w-md" role="tablist" aria-label="Circulars">
          {BOXES.map((b) => (
            <button key={b.key} type="button" role="tab" aria-selected={box === b.key} onClick={() => { setBox(b.key); setTab("ALL"); }}
              className={`flex items-center gap-3 rounded-lg px-4 py-2.5 text-left transition ${box === b.key ? "bg-background shadow-sm ring-1 ring-border" : "text-muted-foreground hover:bg-background/60"}`}>
              <b.icon className={`h-5 w-5 shrink-0 ${box === b.key ? "text-primary" : ""}`} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold leading-tight">{b.label}</span>
                <span className="block truncate text-xs text-muted-foreground">{b.hint}</span>
              </span>
              <Badge variant="secondary">{b.count}</Badge>
            </button>
          ))}
        </div>
      )}
      {canWrite && !inReceived && (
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
      {!inReceived && (
        <div className="flex flex-wrap gap-1.5">
          {TABS.map((t) => (
            <button key={t.key} onClick={() => setTab(t.key)} className={`rounded-full border px-3 py-1 text-sm ${tab === t.key ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}>
              {t.label}{t.key !== "ALL" ? ` (${base.filter((d) => d.status === t.key).length})` : ` (${base.length})`}
            </button>
          ))}
        </div>
      )}
      {loading ? <p className="text-sm text-muted-foreground">Loading documents...</p> : shown.length === 0 ? (
        <div className="rounded-xl border border-dashed px-6 py-10 text-center">
          <p className="text-sm font-medium">{inReceived ? "Nothing received yet." : "No documents here."}</p>
          <p className="mt-1 text-xs text-muted-foreground">{inReceived ? "Circulars, notices and letters published to you appear here, newest first." : canWrite ? "Start with a New Circular, Notice or Letter above." : ""}</p>
        </div>
      ) : (
        <div className="divide-y overflow-hidden rounded-xl border bg-card">
          {shown.map((d) => (
            <button key={d.id} onClick={() => void openFull(d.id)} className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left transition hover:bg-muted/50">
              <Badge variant="outline">{kindName(d)}</Badge>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{d.title}</span>
                <span className="block text-xs text-muted-foreground">
                  {inReceived
                    ? `From ${d.signatory.name ? `${d.signatory.name}, ` : ""}${d.signatory.designation || AUTHOR_LABELS[authorRoleOfDocument(d)]} · ${d.refNo || "-"} · ${formatDate(new Date(d.date))}`
                    : `${d.refNo || "No Ref. No. yet"} · ${formatDate(new Date(d.date))} · ${d.createdByName}`}
                </span>
              </span>
              {!inReceived && <Badge className={STATUS_TONE[d.status]}>{DOCUMENT_STATUS_LABELS[d.status]}</Badge>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
