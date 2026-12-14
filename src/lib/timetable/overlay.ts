// A CRT (Campus Recruitment Training) overlay slot sits in the SAME cell as the section's regular subject. It is
// written by lib/crt/sync.ts, never by a timetable draft, so the draft / publish / unpin paths must not treat it as a
// pinned cell (that would block the host subject's own placement) and must never adopt or rewrite it.
export const CRT_SLOT_KIND = "CRT" as const;

export function isOverlaySlot(s: { kind?: string | null } | null | undefined): boolean {
  return s?.kind === CRT_SLOT_KIND;
}
