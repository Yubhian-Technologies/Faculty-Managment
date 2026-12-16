"use client";

import { ExternalLink } from "lucide-react";
import { profileLinkFor, type ResearchIdKind } from "@/lib/research/profileLinks";

// A researcher ID that opens the person's own page on the service in a new tab.
// An ID with no address to open (blank, free text, an IRINS number) stays plain
// text, so nothing on the page navigates somewhere wrong.
export function ProfileIdLink({ kind, value }: { kind: ResearchIdKind; value: string | null | undefined }) {
  const text = (value ?? "").trim();
  if (!text) return <span className="text-sm text-muted-foreground">-</span>;
  const href = profileLinkFor(kind, text);
  if (!href) return <span className="text-sm text-muted-foreground break-all">{text}</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      // The row itself is clickable (opens the record); the link must not also open it.
      onClick={(e) => e.stopPropagation()}
      className="inline-flex items-center gap-1 text-sm text-primary hover:underline break-all"
    >
      {text}
      <ExternalLink className="h-3 w-3 shrink-0" />
    </a>
  );
}
