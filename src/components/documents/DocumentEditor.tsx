"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { DOCUMENT_KIND_LABELS, type OfficialDocument } from "@/types/officialDocument";
import { recipientLabels } from "@/lib/officialDocuments/rules";
import { ROLE_LABELS, type UserRole } from "@/types/core";
import { BlockEditor } from "./BlockEditor";
import { RecipientPicker } from "./RecipientPicker";
import { DocumentPreview } from "./DocumentPreview";
import { api, post, type DocumentOptions, type DraftDocument, type RecipientPreview } from "./client";

const roleLabel = (r: string) => ROLE_LABELS[r as UserRole] ?? r;

export function DocumentEditor({ initial, onSaved, onCancel }: { initial: DraftDocument; onSaved: (doc: OfficialDocument, sent: boolean) => void; onCancel: () => void }) {
  const [d, setD] = useState<DraftDocument>(initial);
  const [options, setOptions] = useState<DocumentOptions | null>(null);
  const [preview, setPreview] = useState<RecipientPreview | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const isLetter = d.kind === "LETTER";
  const set = (p: Partial<DraftDocument>) => setD((x) => ({ ...x, ...p }));
  const setLetter = (p: Partial<DraftDocument["letter"]>) => setD((x) => ({ ...x, letter: { ...x.letter, ...p } }));

  useEffect(() => { api<DocumentOptions>("/api/college/official-documents/options").then(setOptions).catch(() => toast({ variant: "destructive", title: "Unable to load the recipient choices." })); }, []);

  const code = useCallback((n: string) => options?.departmentCodes?.[n] || n, [options]);
  const printable = useMemo(() => ({
    kind: d.kind, title: isLetter ? d.letter.subject || d.title : d.title, refNo: d.refNo, date: d.date, blocks: d.blocks, letter: isLetter ? d.letter : undefined, signatory: d.signatory,
    toLabels: recipientLabels(d.to, roleLabel, code), copyToLabels: recipientLabels(d.copyTo, roleLabel, code), to: d.to, copyTo: d.copyTo,
  }), [d, isLetter, code]);

  async function countRecipients() {
    try { setPreview(await post<RecipientPreview>("/api/college/official-documents/recipients/preview", { to: d.to, copyTo: d.copyTo })); }
    catch (e) { toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to count the recipients." }); }
  }

  async function save(send: boolean) {
    setBusy(true);
    try {
      const body = { ...d, title: isLetter ? d.letter.subject : d.title };
      const saved = d.id
        ? await post<{ document: OfficialDocument }>(`/api/college/official-documents/${d.id}`, body, "PATCH")
        : await post<{ document: OfficialDocument }>("/api/college/official-documents", body);
      let doc = saved.document;
      if (send) doc = (await post<{ document: OfficialDocument }>(`/api/college/official-documents/${doc.id}/action`, { action: "SUBMIT" })).document;
      toast({ variant: "success", title: send ? "Document sent for approval." : "Draft saved." });
      onSaved(doc, send);
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to save the document. Try again." });
    } finally { setBusy(false); }
  }

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader><CardTitle>{d.id ? "Edit" : "New"} {DOCUMENT_KIND_LABELS[d.kind]}</CardTitle></CardHeader>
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
          <div className="grid gap-4 sm:grid-cols-2">
            <div><Label>Sender&apos;s Name</Label><Input value={d.signatory.name} onChange={(e) => set({ signatory: { ...d.signatory, name: e.target.value } })} /></div>
            <div><Label>Sender&apos;s Designation</Label><Input value={d.signatory.designation} onChange={(e) => set({ signatory: { ...d.signatory, designation: e.target.value } })} placeholder="Vice Chancellor" /></div>
          </div>
          <RecipientPicker title="To" hint="The people this document is addressed to." value={d.to} onChange={(to) => set({ to })} options={options} printed={printable.toLabels} />
          <RecipientPicker title="Copy To" hint="Officials who receive it for information." value={d.copyTo} onChange={(copyTo) => set({ copyTo })} options={options} printed={printable.copyToLabels} />
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <Button type="button" variant="outline" size="sm" onClick={countRecipients}>Count Recipients</Button>
            {preview && (
              <span className="text-muted-foreground">
                Reaches {preview.total} {preview.total === 1 ? "person" : "people"} in the app
                {preview.studentsWithoutLogin > 0 ? ` (${preview.studentsWithoutLogin} matching students have no login yet)` : ""}.
              </span>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => setShowPreview((v) => !v)}>{showPreview ? "Hide Preview" : "Preview"}</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => save(false)}>Save Draft</Button>
        <Button type="button" disabled={busy} onClick={() => save(true)}>Save and Send for Approval</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
      {showPreview && <DocumentPreview doc={printable} />}
    </div>
  );
}
