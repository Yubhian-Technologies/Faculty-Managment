"use client";

import { PersonSearchSelect } from "@/components/shared/PersonSearchSelect";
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
    <PersonSearchSelect className={className} value={value} placeholder="All mentors"
      leading={[{ value: "all", label: "All mentors" }, { value: NO_MENTOR, label: `No mentor${options ? ` (${options.noMentor})` : ""}` }, ...(missing ? [{ value, label: pickedName || "Selected mentor" }] : [])]}
      options={mentors.map((m) => ({ value: m.uid, label: `${m.name} (${m.count})` }))}
      onValueChange={(v) => onChange(v, v === "all" ? "" : v === NO_MENTOR ? "No mentor" : mentors.find((m) => m.uid === v)?.name ?? pickedName ?? "")} />
  );
}
