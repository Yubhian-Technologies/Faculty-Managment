"use client";

import { useState } from "react";
import { Eye, FileDown, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/useToast";
import { cachedProfile } from "@/lib/studentProfile/clientCache";
import type { StudentProfilePdfData } from "@/lib/pdf/studentProfileTemplate";

function fetchProfile(studentId: string, failed: string): Promise<StudentProfilePdfData> {
  return cachedProfile(studentId, async () => {
    const r = await fetch(`/api/college/students/${encodeURIComponent(studentId)}/profile`);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((d as { error?: string }).error || failed);
    return d as StudentProfilePdfData;
  });
}

/** Downloads a student's Student Profile PDF (the server decides who may: HOD, mentor, Principal / VP / College
 *  Admin, T&P, Placement Department). The same profile on the same day keeps its QR verification. */
export function DownloadProfileButton({ studentId, size = "sm", variant = "outline", label = "Download Profile" }: {
  studentId: string; size?: "sm" | "default"; variant?: "outline" | "default" | "secondary"; label?: string;
}) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const d = await fetchProfile(studentId, "Unable to download the profile.");
      const { downloadStudentProfile } = await import("@/lib/pdf/studentProfileTemplate");
      await downloadStudentProfile(d);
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

/** Opens the same Student Profile PDF in a new tab to read, instead of downloading it. */
export function ViewProfileButton({ studentId, size = "sm", variant = "outline", label = "View Profile" }: {
  studentId: string; size?: "sm" | "default"; variant?: "outline" | "default" | "secondary"; label?: string;
}) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    // Opened first, inside the click, so the browser does not block the tab; it is pointed at the PDF once built.
    const win = window.open("", "_blank");
    if (!win) { toast({ variant: "destructive", title: "Unable to open the profile. Allow pop-ups for this site and try again." }); return; }
    win.document.title = "Student Profile";
    win.document.body.innerHTML = "<p style='font-family:sans-serif;padding:24px'>Preparing the profile...</p>";
    setBusy(true);
    try {
      const d = await fetchProfile(studentId, "Unable to open the profile.");
      const { viewStudentProfile } = await import("@/lib/pdf/studentProfileTemplate");
      await viewStudentProfile(d, win);
    } catch (e) {
      win.close();
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button type="button" size={size} variant={variant} onClick={go} disabled={busy}>
      {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Eye className="mr-1.5 h-4 w-4" />}{busy ? "Preparing..." : label}
    </Button>
  );
}
