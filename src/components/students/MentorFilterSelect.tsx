"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { NO_MENTOR, type MentorOption } from "@/lib/students/mentorFilter";

export type MentorOptions = { mentors: MentorOption[]; noMentor: number };

/**
 * The student lists' Mentor filter: "All mentors", "No mentor", or one mentor. The choices come from the last
 * list response (`mentorOptions` - the mentors of the students the other filters match); a picked mentor the
 * current choices no longer hold is still shown, so the filter never silently changes.
 * Value "all" = no filter; anything else is sent as `mentor=`.
 */
export function MentorFilterSelect({ value, onChange, options, pickedName, className = "sm:w-56" }: {
  value: string;
  onChange: (value: string, name: string) => void;
  options: MentorOptions | null;
  /** The picked mentor's name, kept from when it was picked (shown if the choices no longer hold it). */
  pickedName?: string;
  className?: string;
}) {
  const mentors = options?.mentors ?? [];
  const missing = value !== "all" && value !== NO_MENTOR && !mentors.some((m) => m.uid === value);
  return (
    <Select value={value} onValueChange={(v) => onChange(v, v === "all" ? "" : v === NO_MENTOR ? "No counsellor" : mentors.find((m) => m.uid === v)?.name ?? pickedName ?? "")}>
      <SelectTrigger className={className} aria-label="Counsellor"><SelectValue placeholder="All counsellors" /></SelectTrigger>
      <SelectContent>
        <SelectItem value="all">All counsellors</SelectItem>
        <SelectItem value={NO_MENTOR}>No counsellor{options ? ` (${options.noMentor})` : ""}</SelectItem>
        {missing && <SelectItem value={value}>{pickedName || "Selected counsellor"}</SelectItem>}
        {mentors.map((m) => <SelectItem key={m.uid} value={m.uid}>{m.name} ({m.count})</SelectItem>)}
      </SelectContent>
    </Select>
  );
}
