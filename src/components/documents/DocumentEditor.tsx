"use client";
import { Check, ChevronsUpDown, UserRound } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { DOCUMENT_KIND_LABELS, kindName, type OfficialDocument } from "@/types/officialDocument";
import { recipientLabels } from "@/lib/officialDocuments/rules";
import { ROLE_LABELS, type UserRole } from "@/types/core";
import { BlockEditor } from "./BlockEditor";
import { RecipientPicker } from "./RecipientPicker";
import { DocumentPreview } from "./DocumentPreview";
import { api, post, type DocumentOptions, type DraftDocument } from "./client";

type SenderChoice = { key: string; value: string; post: string; label: string; names: string[] };
const senderKey = (role: string, post: string) => `${role}|${post}`;

/** A dropdown of the College Leadership roles, each with whoever holds it now. */
function SenderSelect({ senders, value, disabled, onPick }: { senders: SenderChoice[]; value: string; disabled?: boolean; onPick: (s: SenderChoice) => void }) {
  const [open, setOpen] = useState(false);
  const cur = senders.find((s) => s.key === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" disabled={disabled} className="flex w-full items-center gap-3 rounded-xl border bg-card px-3 py-2.5 text-left shadow-sm transition hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:cursor-not-allowed disabled:opacity-70 sm:max-w-md">
          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${cur ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}><UserRound className="h-4 w-4" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">{cur ? cur.label : "Select the sender"}</span>
            <span className="block truncate text-xs text-muted-foreground">{cur ? (cur.names.join(", ") || "No one holds this role yet") : "Choose a College Leadership role"}</span>
          </span>
          <ChevronsUpDown className="h-4 w-4 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-72 p-1">
        <p className="px-2 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">College Leadership</p>
        <div className="max-h-72 overflow-y-auto">
          {senders.map((s) => (
            <button key={s.key} type="button" disabled={s.names.length === 0} onClick={() => { onPick(s); setOpen(false); }} className={`flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition enabled:hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 ${s.key === value ? "bg-primary/5" : ""}`}>
              <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${s.key === value ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}><UserRound className="h-4 w-4" /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{s.label}</span>
                <span className="block truncate text-xs text-muted-foreground">{s.names.length ? s.names.join(", ") : "Not assigned in this college yet"}</span>
              </span>
              {s.key === value && <Check className="h-4 w-4 text-primary" />}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

const roleLabel = (r: string) => ROLE_LABELS[r as UserRole] ?? r;

export function DocumentEditor({ initial, onSaved, onCancel }: { initial: DraftDocument; onSaved: (doc: OfficialDocument, sent: boolean) => void; onCancel: () => void }) {
  const [d, setD] = useState<DraftDocument>(initial);
  const [options, setOptions] = useState<DocumentOptions | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const isLetter = d.kind === "LETTER";
  const senderEditing = d.status === "PENDING_APPROVAL"; // the sender changing a document that waits for them
  const set = (p: Partial<DraftDocument>) => setD((x) => ({ ...x, ...p }));
  const setLetter = (p: Partial<DraftDocument["letter"]>) => setD((x) => ({ ...x, letter: { ...x.letter, ...p } }));

  useEffect(() => { api<DocumentOptions>("/api/college/official-documents/options").then(setOptions).catch(() => toast({ variant: "destructive", title: "Unable to load the recipient choices." })); }, []);

  const code = useCallback((n: string) => options?.departmentCodes?.[n] || n, [options]);
  const printable = useMemo(() => ({
    kind: d.kind, kindLabel: d.kindLabel, title: isLetter ? d.letter.subject || d.title : d.title, refNo: d.refNo, source: d.source, date: d.date, blocks: d.blocks, letter: isLetter ? d.letter : undefined, signatory: d.signatory,
    toLabels: recipientLabels(d.to, roleLabel, code), copyToLabels: recipientLabels(d.copyTo, roleLabel, code), to: d.to, copyTo: d.copyTo,
  }), [d, isLetter, code]);

  async function save(send: boolean) {
    setBusy(true);
    try {
      const body = { ...d, title: isLetter ? d.letter.subject : d.title };
      const saved = d.id
        ? await post<{ document: OfficialDocument }>(`/api/college/official-documents/${d.id}`, body, "PATCH")
        : await post<{ document: OfficialDocument }>("/api/college/official-documents", body);
      let doc = saved.document;
      if (send) doc = (await post<{ document: OfficialDocument }>(`/api/college/official-documents/${doc.id}/action`, { action: "SUBMIT" })).document;
      toast({ variant: "success", title: send ? "Document sent for approval." : senderEditing ? "Changes saved. The person who prepared it has been told." : "Draft saved." });
      onSaved(doc, send);
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to save the document. Try again." });
    } finally { setBusy(false); }
  }

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader><CardTitle>{d.id ? "Edit" : "New"} {kindName(d)}</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <Label>Document Type</Label>
              <select className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm disabled:opacity-60" disabled={Boolean(d.id)} value={d.kind} onChange={(e) => set({ kind: e.target.value as DraftDocument["kind"] })}>
                {Object.entries(DOCUMENT_KIND_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </div>
            <div><Label>Date</Label><Input type="date" value={d.date} onChange={(e) => set({ date: e.target.value })} /></div>
            <div><Label>Ref. No.</Label><Input value={d.refNo ?? ""} onChange={(e) => set({ refNo: e.target.value })} maxLength={80} placeholder="For example: VWU/CIR/2026-27/001" /></div>
          </div>

          {d.kind === "OTHER" && (
            <div><Label>Type Name</Label><Input value={d.kindLabel} maxLength={40} onChange={(e) => set({ kindLabel: e.target.value })} placeholder="For example: Memorandum, Office Order" /></div>
          )}

          <div><Label>Reference / Source</Label><Input value={d.source ?? ""} maxLength={300} onChange={(e) => set({ source: e.target.value })} placeholder="For example: Government of A.P. Order No. 12 dated 10/12/2026; JNTU-K Circular; Management Letter" /></div>

          {!isLetter && <div><Label>Title</Label><Input value={d.title} onChange={(e) => set({ title: e.target.value })} placeholder="For example: Constitution of the Staff Grievance Redressal Cell" /></div>}

          {isLetter && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div><Label>From</Label><Textarea rows={4} value={d.letter.from} onChange={(e) => setLetter({ from: e.target.value })} placeholder={"Name\nDesignation\nDepartment"} /></div>
              <div><Label>To</Label><Textarea rows={4} value={d.letter.to} onChange={(e) => setLetter({ to: e.target.value })} placeholder={"The Director (Administration)\nSri Vishnu Educational Society"} /></div>
              <div><Label>Through (optional)</Label><Input value={d.letter.through} onChange={(e) => setLetter({ through: e.target.value })} placeholder="Proper Channel" /></div>
              <div><Label>Salutation</Label><Input value={d.letter.salutation} onChange={(e) => setLetter({ salutation: e.target.value })} placeholder="Respected Sir," /></div>
              <div className="sm:col-span-2"><Label>Subject</Label><Input value={d.letter.subject} onChange={(e) => setLetter({ subject: e.target.value })} /></div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>{isLetter ? "Body" : "Content"}</CardTitle></CardHeader>
        <CardContent><BlockEditor blocks={d.blocks} onChange={(blocks) => set({ blocks })} /></CardContent>
      </Card>

      {isLetter && (
        <Card>
          <CardContent className="grid gap-4 pt-6 sm:grid-cols-2">
            <div><Label>Closing</Label><Textarea rows={2} value={d.letter.closing} onChange={(e) => setLetter({ closing: e.target.value })} placeholder="Submitted for your kind information and necessary approval." /></div>
            <div><Label>Regards</Label><Textarea rows={2} value={d.letter.regards} onChange={(e) => setLetter({ regards: e.target.value })} placeholder="With thanks and regards," /></div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle>Sender and Recipients</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div>
            <Label>Who Is Sending This?</Label>
            <p className="mb-2 text-xs text-muted-foreground">The leader you choose signs the document, approves or returns it, can change it while it waits, and can publish it.</p>
            <SenderSelect
              senders={options?.senders ?? []}
              value={senderKey(d.senderRole, d.senderPost)}
              disabled={senderEditing}
              onPick={(s) => set({ senderRole: s.value, senderPost: s.post, signatory: { name: s.names.length === 1 ? s.names[0] : "", designation: s.label } })}
            />
            {d.senderRole && (() => {
              const s = options?.senders?.find((x) => x.key === senderKey(d.senderRole, d.senderPost));
              const pickName = !senderEditing && s && s.names.length !== 1;
              return (
                <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg bg-muted/50 px-3 py-2 text-sm">
                  <span className="text-muted-foreground">Signed as</span>
                  {pickName && s && s.names.length > 1 ? (
                    <select className="rounded-md border bg-background px-2 py-1 text-sm" value={d.signatory.name} onChange={(e) => set({ signatory: { ...d.signatory, name: e.target.value } })}>
                      <option value="">Select the name</option>
                      {s.names.map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                  ) : pickName ? (
                    <Input className="h-8 max-w-xs bg-background" value={d.signatory.name} onChange={(e) => set({ signatory: { ...d.signatory, name: e.target.value } })} placeholder="Type the name" />
                  ) : <b>{d.signatory.name || "-"}</b>}
                  <span className="text-muted-foreground">·</span>
                  <b>{d.signatory.designation}</b>
                </div>
              );
            })()}
            {senderEditing && <p className="mt-2 text-xs text-muted-foreground">You are the sender: your changes are saved straight away and the person who prepared it is told what you changed.</p>}
          </div>
          <RecipientPicker title="To" hint="The people this document is addressed to." value={d.to} onChange={(to) => set({ to })} options={options} printed={printable.toLabels} />
          <RecipientPicker title="Copy To" hint="Officials who receive it for information." value={d.copyTo} onChange={(copyTo) => set({ copyTo })} options={options} printed={printable.copyToLabels} />
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => setShowPreview((v) => !v)}>{showPreview ? "Hide Preview" : "Preview"}</Button>
        {senderEditing ? (
          <Button type="button" disabled={busy} onClick={() => save(false)}>Save Changes</Button>
        ) : (
          <>
            <Button type="button" variant="outline" disabled={busy} onClick={() => save(false)}>Save Draft</Button>
            <Button type="button" disabled={busy} onClick={() => save(true)}>Save and Send for Approval</Button>
          </>
        )}
        <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
      {showPreview && <DocumentPreview doc={printable} />}
    </div>
  );
}
