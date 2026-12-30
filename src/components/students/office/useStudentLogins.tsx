"use client";

import { useState } from "react";
import { StudentPasswordDialog } from "@/components/students/StudentPasswordDialog";
import { toast } from "@/hooks/useToast";
import type { StudentListItem } from "@/types";

/** Creating and resetting student logins: the password dialog and both requests. */
export function useStudentLogins({ selectedIds, students, reloadStudents, clearSelection }: {
  selectedIds: string[]; students: StudentListItem[]; reloadStudents: () => unknown; clearSelection: () => void;
}) {
  // The office types the password (it is never generated). It goes to the server,
  // which hands it to Firebase Auth - nothing stores or shows it again.
  const [passwordDialog, setPasswordDialog] = useState<
    | { kind: "single"; student: StudentListItem }
    | { kind: "bulk" }
    | null
  >(null);

  function handleCreateOrResetLogin(s: StudentListItem) {
    setPasswordDialog({ kind: "single", student: s });
  }

  async function submitSinglePassword(s: StudentListItem, password: string): Promise<string | null> {
    const isReset = !!s.uid;
    const url = isReset
      ? `/api/college/students/${s.id}/reset-login-password`
      : `/api/college/students/${s.id}/create-login`;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; alreadyExisted?: boolean };
      if (!res.ok || !json.ok) return json.error ?? "Unable to update login";
      toast({
        variant: "success",
        title: isReset
          ? `Password updated for ${s.name}`
          : json.alreadyExisted ? `${s.name} already has a login` : `Login created for ${s.name}`,
      });
      if (!isReset) void reloadStudents();
      return null;
    } catch {
      return "Network error - try again";
    }
  }

  const [isBulkCreatingLogins, setIsBulkCreatingLogins] = useState(false);

  async function submitBulkPassword(password: string): Promise<string | null> {
    if (selectedIds.length === 0) return "Select at least one student";
    setIsBulkCreatingLogins(true);
    try {
      const res = await fetch("/api/college/students/bulk-create-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentIds: selectedIds, password }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        created?: { id: string }[];
        skipped?: { id: string; reason: string }[];
        error?: string;
      };
      if (!res.ok || !json.ok) return json.error ?? "Unable to create logins";
      const createdCount = json.created?.length ?? 0;
      const skipped = json.skipped ?? [];
      toast({
        variant: "success",
        title: `${createdCount} login${createdCount === 1 ? "" : "s"} created${skipped.length ? ` (${skipped.length} skipped)` : ""}`,
      });
      if (skipped.length > 0) {
        const nameById = new Map(students.map((st) => [st.id, st.name]));
        toast({
          variant: "destructive",
          title: "Some students were skipped",
          description: skipped.slice(0, 5).map((sk) => `${nameById.get(sk.id) ?? sk.id}: ${sk.reason}`).join("; ") + (skipped.length > 5 ? `; and ${skipped.length - 5} more` : ""),
        });
      }
      clearSelection();
      void reloadStudents();
      return null;
    } catch {
      return "Network error - try again";
    } finally {
      setIsBulkCreatingLogins(false);
    }
  }

  const dialog = (
    <StudentPasswordDialog
      open={passwordDialog !== null}
      onClose={() => setPasswordDialog(null)}
      title={
        passwordDialog?.kind === "single"
          ? (passwordDialog.student.uid ? `New password for ${passwordDialog.student.name}` : `Create login for ${passwordDialog.student.name}`)
          : `Create logins for ${selectedIds.length} student${selectedIds.length === 1 ? "" : "s"}`
      }
      description={
        passwordDialog?.kind === "single"
          ? (passwordDialog.student.uid
              ? "Set the password this student will sign in with, together with their Regd. No. The old password stops working."
              : "Choose the password this student will sign in with, together with their Regd. No.")
          : "Every selected student gets a login with this same password, signing in with their own Regd. No. They can change it after signing in, or you can reset any one of them later."
      }
      submitLabel={passwordDialog?.kind === "single" && passwordDialog.student.uid ? "Set password" : "Create login"}
      onSubmit={(password) =>
        passwordDialog?.kind === "single" ? submitSinglePassword(passwordDialog.student, password) : submitBulkPassword(password)
      }
    />
  );

  return {
    dialog,
    isBulkCreatingLogins,
    createOrResetLogin: handleCreateOrResetLogin,
    createLogins: () => setPasswordDialog({ kind: "bulk" }),
  };
}
