"use client";

import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@/hooks/useToast";
import { actOnRequest, uploadProof, type PermissionRequestView, type RequestAction } from "./api";
import { changedValues, editValuesOf, type EditValues } from "./manageFields";
import { ACTION_COPY } from "./requestActionCopy";

// The state behind the "act on a request" dialog (approve, reject, withdraw, revoke, edit, proof ...): which request and
// action are open, the note, the proof files, the keep / remove choice and the in-flight flags. The list component only
// renders; everything it does to this state goes through the functions returned here.

export type PendingAction = { request: PermissionRequestView; action: RequestAction; needsRemark: boolean } | null;

export interface ProofFile { url: string; name: string }
export type PastAttendanceChoice = "KEEP" | "REMOVE" | "";

export const MAX_PROOF_FILES = 5;

/** Actions that judge what is on the card, so the server must refuse them if the request changed meanwhile. */
const JUDGES_THE_CARD: ReadonlySet<RequestAction> = new Set<RequestAction>(["APPROVE", "REJECT", "VERIFY_PROOF", "RETURN_PROOF", "REJECT_PROOF", "MARK_DOCS_RECEIVED"]);

export function useRequestActionDialog() {
  const qc = useQueryClient();
  const [pending, setPending] = useState<PendingAction>(null);
  const [remark, setRemark] = useState("");
  const [proofLaterOverride, setProofLaterOverride] = useState(false);
  const [pastAttendance, setPastAttendance] = useState<PastAttendanceChoice>("");
  const [edit, setEdit] = useState<EditValues | null>(null);
  const [proofFiles, setProofFiles] = useState<ProofFile[]>([]);
  const [uploadingProof, setUploadingProof] = useState(false);
  const [busy, setBusy] = useState(false);
  const proofFileRef = useRef<HTMLInputElement>(null);

  /** Opens the dialog for a request, with every field reset to what that action starts from. */
  function open(next: Exclude<PendingAction, null>) {
    setRemark("");
    setProofLaterOverride(!!next.request.payload.proofLater);
    setProofFiles([]);
    setPastAttendance("");
    setEdit(next.action === "EDIT" || next.action === "RESUBMIT" ? editValuesOf(next.request) : null);
    setPending(next);
  }

  const close = () => setPending(null);
  const removeProofFile = (index: number) => setProofFiles((cur) => cur.filter((_, i) => i !== index));

  async function onProofFile(files: FileList | null) {
    if (!files?.length) return;
    if (proofFiles.length + files.length > MAX_PROOF_FILES) {
      toast({ variant: "destructive", title: `Unable to add more files. A request takes at most ${MAX_PROOF_FILES} proof files.` });
      return;
    }
    setUploadingProof(true);
    try {
      const uploaded: ProofFile[] = [];
      for (const f of Array.from(files)) uploaded.push(await uploadProof(f));
      setProofFiles((cur) => [...cur, ...uploaded]);
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to upload the file. Try again." });
    } finally {
      setUploadingProof(false);
      if (proofFileRef.current) proofFileRef.current.value = "";
    }
  }

  /** What the action sends besides the note: the approval's proof-later choice, the files, the keep / remove choice or the edits. */
  function extraFor(p: Exclude<PendingAction, null>) {
    const changes = edit && (p.action === "EDIT" || p.action === "RESUBMIT") ? changedValues(p.request, edit) : undefined;
    if (p.action === "APPROVE") return p.request.payload.eventLocation === "INTERNAL" ? undefined : { proofLater: proofLaterOverride };
    if (p.action === "SUBMIT_PROOF" || p.action === "ADD_DOCUMENTS") return { files: proofFiles };
    if (p.action === "REVOKE" && pastAttendance) return { pastAttendance };
    return changes ? { changes } : undefined;
  }

  async function confirm() {
    if (!pending) return;
    if (pending.needsRemark && !remark.trim()) {
      toast({ variant: "destructive", title: "Unable to continue. Add a reason first." });
      return;
    }
    if ((pending.action === "SUBMIT_PROOF" || pending.action === "ADD_DOCUMENTS") && proofFiles.length === 0) {
      toast({ variant: "destructive", title: "Unable to continue. Upload at least one proof file first." });
      return;
    }
    setBusy(true);
    try {
      const version = JUDGES_THE_CARD.has(pending.action) ? { version: pending.request.version } : {};
      await actOnRequest(pending.request.id, pending.action, remark.trim() || undefined, { ...extraFor(pending), ...version });
      toast({ variant: "success", title: ACTION_COPY[pending.action].done });
      setPending(null);
      setRemark("");
      setProofFiles([]);
      await qc.invalidateQueries({ queryKey: ["student-permissions"] });
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to complete the action. Try again." });
    } finally {
      setBusy(false);
    }
  }

  return {
    pending, copy: pending ? ACTION_COPY[pending.action] : null,
    remark, setRemark, proofLaterOverride, setProofLaterOverride, pastAttendance, setPastAttendance, edit, setEdit,
    proofFiles, removeProofFile, uploadingProof, busy, proofFileRef,
    open, close, onProofFile, confirm,
  };
}
