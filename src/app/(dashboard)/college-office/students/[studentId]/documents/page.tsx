"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, FileText, Plus, Trash2, Download } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { FileUpload } from "@/components/shared/FileUpload";
import { toast } from "@/hooks/useToast";
import { LIST_BACK_PARAM, safeListBack, withListBack } from "@/lib/listReturn";
import { STUDENT_DOCUMENT_TYPE_LABELS, resolveStudentDocumentTypeLabel } from "@/types";
import type { StudentDocument, StudentDocumentType } from "@/types";

export default function StudentDocumentsPage() {
  const { studentId } = useParams<{ studentId: string }>();
  const router = useRouter();
  // The profile this page sits under keeps the Students list it was opened from,
  // so its own Back still returns to that list (filters, page).
  const listBack = safeListBack(useSearchParams().get(LIST_BACK_PARAM), "/college-office/students");
  const profileHref = withListBack(`/college-office/students/${studentId}`, listBack, "/college-office/students");
  const [documents, setDocuments] = useState<StudentDocument[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [documentType, setDocumentType] = useState<StudentDocumentType | "">("");
  const [customTypeLabel, setCustomTypeLabel] = useState("");
  const [description, setDescription] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<StudentDocument | null>(null);

  async function loadDocuments() {
    setIsLoading(true);
    setLoadFailed(false);
    try {
      const res = await fetch(`/api/college/students/${studentId}/documents`);
      const json = (await res.json()) as { documents?: StudentDocument[]; error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to load the documents.");
      setDocuments(json.documents ?? []);
    } catch (err) {
      setLoadFailed(true);
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to load the documents." });
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    void loadDocuments();
  }, [studentId]);

  function resetForm() {
    setDocumentType("");
    setCustomTypeLabel("");
    setDescription("");
    setSelectedFile(null);
  }

  async function handleSave() {
    if (!documentType || (documentType === "OTHER" && !customTypeLabel.trim()) || !selectedFile) {
      toast({ variant: "destructive", title: "Select a document type and a file." });
      return;
    }
    setIsSaving(true);
    try {
      const formData = new FormData();
      formData.append("file", selectedFile);
      formData.append("studentId", studentId);
      const uploadRes = await fetch("/api/upload/student-document", { method: "POST", body: formData });
      const uploadJson = (await uploadRes.json()) as { url?: string; fileName?: string; fileType?: string; fileSize?: number; error?: string };
      if (!uploadRes.ok || !uploadJson.url) {
        toast({ variant: "destructive", title: uploadJson.error ?? "Unable to upload the file." });
        return;
      }

      const createRes = await fetch(`/api/college/students/${studentId}/documents`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          documentType,
          ...(documentType === "OTHER" ? { customTypeLabel: customTypeLabel.trim() } : {}),
          description: description.trim(),
          fileUrl: uploadJson.url,
          fileName: uploadJson.fileName,
          fileType: uploadJson.fileType,
          fileSize: uploadJson.fileSize,
        }),
      });
      const createJson = (await createRes.json()) as { ok?: boolean; error?: string };
      if (!createRes.ok || !createJson.ok) {
        toast({ variant: "destructive", title: createJson.error ?? "Unable to save the document." });
        return;
      }

      toast({ variant: "success", title: "Document uploaded." });
      setDialogOpen(false);
      resetForm();
      void loadDocuments();
    } catch {
      toast({ variant: "destructive", title: "Unable to upload the document. Check your connection and try again." });
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      const res = await fetch(`/api/college/students/${studentId}/documents/${deleteTarget.id}`, { method: "DELETE" });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        toast({ variant: "destructive", title: json.error ?? "Unable to delete the document." });
        return;
      }
      toast({ variant: "success", title: "Document removed." });
      setDeleteTarget(null);
      void loadDocuments();
    } catch {
      toast({ variant: "destructive", title: "Unable to delete the document. Check your connection and try again." });
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Student Documents"
        description="Certificates and documents on file for this student."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => router.push(profileHref)}>
              <ArrowLeft className="h-4 w-4 mr-1.5" /> Back to Student
            </Button>
            <Button size="sm" onClick={() => setDialogOpen(true)}>
              <Plus className="h-4 w-4 mr-1.5" /> Upload Document
            </Button>
          </>
        }
      />

      {isLoading ? (
        <div className="h-48 rounded-xl border bg-muted/30 animate-pulse" />
      ) : loadFailed ? (
        <div className="space-y-3 rounded-xl border p-6 text-center">
          <p className="text-sm text-destructive">Unable to load the documents.</p>
          <Button variant="outline" onClick={() => void loadDocuments()}>Try Again</Button>
        </div>
      ) : documents.length === 0 ? (
        <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          <FileText className="h-8 w-8 mx-auto text-muted-foreground/50 mb-2" />
          <p className="font-medium text-foreground">No documents uploaded yet.</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => setDialogOpen(true)}>Upload Document</Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {documents.map((d) => (
            <Card key={d.id}>
              <CardContent className="p-4 space-y-2">
                <Badge variant="outline" className="rounded-full bg-primary/10 text-primary border-primary/20 font-medium">
                  {resolveStudentDocumentTypeLabel(d)}
                </Badge>
                {d.description && <p className="text-xs text-muted-foreground line-clamp-2">{d.description}</p>}
                {d.selfUploaded && <p className="text-xs text-muted-foreground">Uploaded by the student.</p>}
                <div className="flex items-center justify-between pt-2 border-t border-border/60">
                  <a href={d.fileUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-primary font-medium flex items-center gap-1 hover:underline">
                    <Download className="h-3.5 w-3.5" /> Download
                  </a>
                  <button onClick={() => setDeleteTarget(d)} type="button" className="inline-flex size-10 items-center justify-center rounded-md text-destructive hover:bg-destructive/10 sm:size-8" title="Remove Document" aria-label={`Remove ${resolveStudentDocumentTypeLabel(d)}`}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={(open) => { setDialogOpen(open); if (!open) resetForm(); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Upload Document</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="doc-type">Document Type *</Label>
              <Select value={documentType} onValueChange={(v) => setDocumentType(v as StudentDocumentType)}>
                <SelectTrigger id="doc-type">
                  <SelectValue placeholder="Select document type" />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(STUDENT_DOCUMENT_TYPE_LABELS).map(([value, label]) => (
                    <SelectItem key={value} value={value}>{label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {documentType === "OTHER" && (
              <div className="space-y-1.5">
                <Label htmlFor="doc-custom-type">Custom Document Type</Label>
                <Input id="doc-custom-type" value={customTypeLabel} onChange={(e) => setCustomTypeLabel(e.target.value)} placeholder="Name of the document" />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="doc-description">Description (optional)</Label>
              <Textarea id="doc-description" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} />
            </div>
            <div className="space-y-1.5">
              <Label>File *</Label>
              <FileUpload onFileSelect={setSelectedFile} accept=".pdf,.png,.jpg,.jpeg" maxSizeMB={10} />
              {selectedFile && <p className="text-xs text-muted-foreground">{selectedFile.name}</p>}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button onClick={() => void handleSave()} loading={isSaving}>Upload</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Remove Document?"
        description={`"${deleteTarget ? resolveStudentDocumentTypeLabel(deleteTarget) : ""}" will be permanently removed.`}
        confirmLabel="Remove"
        variant="destructive"
        loading={isDeleting}
        onConfirm={() => void handleDelete()}
      />
    </div>
  );
}
