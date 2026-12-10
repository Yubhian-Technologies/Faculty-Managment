"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { BackButton } from "@/components/theatre/BackButton";

/** Where the Back button goes from a path: the page above it (never browser history, which can land on the sign-in page). */
export function parentOf(path: string): string {
  const clean = path.replace(/\/+$/, "");
  const history = clean.indexOf("/history/");
  if (history > 0) return clean.slice(0, history);
  return clean.slice(0, clean.lastIndexOf("/")) || "/";
}

/**
 * Wraps every Theatre Admin / student Movie Shows page: a Back button on every page except the home page,
 * and the `theatre-fx` class that gives buttons, cards and page changes their smooth motion (see globals.css).
 */
export function TheatreShell({ home, children }: { home: string; children: ReactNode }) {
  const path = usePathname() ?? home;
  const atHome = path.replace(/\/+$/, "") === home;
  return (
    <div className="theatre-fx">
      {!atHome && <BackButton fallbackHref={parentOf(path)} />}
      {/* Keyed by path so each page change plays the entrance again. */}
      <div key={path} className="fx-page">{children}</div>
    </div>
  );
}
