"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { dmy } from "@/lib/utils";

// The reason step of a check-in (lib/attendance/checkInReasons.ts): before a check-in, the days still open to correct
// that the person checked in on and never checked out are listed, and a reason is asked for each. The server refuses
// the check-in without them, and sends each as an attendance regularization for the approver to decide.

export interface MissedDay { date: string; checkIn: string; recordId: string }

const MIN = 5;

/** The caller's missed days, fetched each time the check-in dialog opens (null while loading). */
export function useForgotCheckOut(active: boolean) {
  const q = useQuery({
    queryKey: ["attendance", "regularizations", "check-in"],
    enabled: active,
    staleTime: 0,
    // Never refetched under an open dialog (it would drop what is being typed); asked again at each opening.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async () => {
      // Unreadable: go on to the scan; the server asks again if anything is owed.
      try {
        const r = await fetch("/api/college/attendance/regularizations?view=check-in");
        return r.ok ? ((await r.json()) as { days?: MissedDay[] }).days ?? [] : [];
      } catch {
        return [];
      }
    },
  });
  const [reasons, setReasons] = useState<Record<string, string> | null>(null);
  // The last answer is kept while it is asked again (a cancelled attempt's days are still owed; the server decides).
  const days = active ? (q.data ?? null) : null;
  return {
    days,
    reasons,
    done: reasons !== null,
    finish: (r: Record<string, string>) => setReasons(r),
    reset: () => setReasons(null),
  };
}

export function ForgotCheckOutStep({ days, open, onOpenChange, onDone }: {
  days: MissedDay[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: (reasons: Record<string, string>) => void;
}) {
  const [text, setText] = useState<Record<string, string>>({});
  const ready = days.every((d) => (text[d.date] ?? "").trim().length >= MIN);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>You Didn&apos;t Check Out</DialogTitle>
          <DialogDescription>
            Give a reason for each day below, then check in. These days stay Not Checked Out until your approver decides them.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[50vh] space-y-3 overflow-y-auto">
          {days.map((d) => (
            <div key={d.date} className="space-y-1.5 rounded-md border p-3">
              <Label htmlFor={`forgot-${d.date}`} className="flex items-center gap-1.5 text-sm font-medium text-amber-700">
                <AlertTriangle className="h-4 w-4" />
                {dmy(d.date)} - checked in at {d.checkIn}, no check-out
              </Label>
              <Textarea
                id={`forgot-${d.date}`}
                rows={2}
                maxLength={300}
                placeholder="Why didn't you check out?"
                value={text[d.date] ?? ""}
                onChange={(e) => setText((m) => ({ ...m, [d.date]: e.target.value }))}
              />
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            disabled={!ready}
            onClick={() => onDone(Object.fromEntries(days.map((d) => [d.date, (text[d.date] ?? "").trim()])))}
          >
            Continue to Check In
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
