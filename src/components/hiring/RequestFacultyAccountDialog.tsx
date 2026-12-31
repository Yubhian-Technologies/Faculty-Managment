"use client";

import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { EMPLOYEE_CATEGORY_LABELS, STAFF_EMPLOYEE_CATEGORY_LABELS } from "@/types";
import type { EmployeeCategory, PositionCategory } from "@/types";

interface RequestFacultyAccountDialogProps {
  offerId: string;
  candidateName: string;
  candidateEmail?: string;
  /** The hired post's category: a supporting staff hire gets a staff account, with its own category list. */
  positionCategory?: PositionCategory;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmitted: () => void;
}

export function RequestFacultyAccountDialog({
  offerId,
  candidateName,
  candidateEmail,
  positionCategory,
  open,
  onOpenChange,
  onSubmitted,
}: RequestFacultyAccountDialogProps) {
  const [officialEmail, setOfficialEmail] = useState(candidateEmail ?? "");
  const [employeeCategory, setEmployeeCategory] = useState<EmployeeCategory | "">("");
  const [specialization, setSpecialization] = useState("");
  const [qualification, setQualification] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isStaff = positionCategory === "SUPPORTING_STAFF";
  const accountLabel = isStaff ? "Supporting Staff" : "Faculty";
  const categoryLabels: Record<string, string> = isStaff ? STAFF_EMPLOYEE_CATEGORY_LABELS : EMPLOYEE_CATEGORY_LABELS;

  async function handleSubmit() {
    if (!officialEmail.trim() || !employeeCategory) {
      toast({ variant: "destructive", title: "Official email and employee category are required" });
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/college/faculty-account-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          offerId,
          officialEmail: officialEmail.trim(),
          employeeCategory,
          specialization: specialization.trim() || undefined,
          qualification: qualification.trim() || undefined,
        }),
      });
      const data = await res.json() as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to submit request");
      toast({ variant: "success", title: `${accountLabel} account requested.`, description: "The Webmaster has been notified." });
      onOpenChange(false);
      onSubmitted();
    } catch (err) {
      toast({ variant: "destructive", title: "Unable to submit request", description: err instanceof Error ? err.message : undefined });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Request {accountLabel} Account</DialogTitle>
          <DialogDescription>
            Send {candidateName}&rsquo;s details to the Webmaster to create their login.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>Official / Recommended Email *</Label>
            <Input value={officialEmail} onChange={(e) => setOfficialEmail(e.target.value)} placeholder="name@college.edu" />
          </div>
          <div className="space-y-2">
            <Label>Employee Category *</Label>
            <Select value={employeeCategory} onValueChange={(v) => setEmployeeCategory(v as EmployeeCategory)}>
              <SelectTrigger>
                <SelectValue placeholder="Select employee category..." />
              </SelectTrigger>
              <SelectContent>
                {Object.keys(categoryLabels).map((t) => (
                  <SelectItem key={t} value={t}>{categoryLabels[t]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Specialization</Label>
            <Input value={specialization} onChange={(e) => setSpecialization(e.target.value)} placeholder="Machine Learning" />
          </div>
          <div className="space-y-2">
            <Label>Highest Qualification</Label>
            <Input value={qualification} onChange={(e) => setQualification(e.target.value)} placeholder="Ph.D in Computer Science" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>Cancel</Button>
          <Button onClick={() => void handleSubmit()} loading={isSubmitting}>Submit Request</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
