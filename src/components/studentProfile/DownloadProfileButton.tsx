"use client";

import { useState } from "react";
import { FileDown, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/useToast";
import type { StudentProfilePdfData } from "@/lib/pdf/studentProfileTemplate";

/** Downloads a student's Student Profile PDF (the server decides who may: HOD, mentor, Principal / VP / College
 *  Admin, T&P, Placement Department). Each download gets its own QR verification. */
export function DownloadProfileButton({ studentId, size = "sm", variant = "outline", label = "Download Profile" }: {
  studentId: string; size?: "sm" | "default"; variant?: "outline" | "default" | "secondary"; label?: string;
}) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const r = await fetch(`/api/college/students/${encodeURIComponent(studentId)}/profile`);
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((d as { error?: string }).error || "Unable to download the profile.");
      const { downloadStudentProfile } = await import("@/lib/pdf/studentProfileTemplate");
      await downloadStudentProfile(d as StudentProfilePdfData);
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button type="button" size={size} variant={variant} onClick={go} disabled={busy}>
      {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <FileDown className="mr-1.5 h-4 w-4" />}{busy ? "Preparing..." : label}
    </Button>
  );
}
