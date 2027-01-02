"use client";

import Link from "next/link";
import { cn } from "@/lib/utils";

// A true segmented control (2-4 fixed options, single track) - distinct from
// the app's other "filter chip" pattern (many/dynamic options, e.g. status or
// college filters) which stays as separate wrapping pill buttons since a
// single sliding track doesn't hold up once options wrap across lines.
export interface SegmentedTabsOption {
  key: string;
  label: string;
  href?: string; // renders this option as a Link instead of a button
}

interface SegmentedTabsProps {
  options: SegmentedTabsOption[];
  value: string;
  onChange?: (key: string) => void;
  className?: string;
  /** Greys the buttons out and stops them being pressed (button options only). */
  disabled?: boolean;
}

export function SegmentedTabs({ options, value, onChange, className, disabled }: SegmentedTabsProps) {
  return (
    <div className={cn("inline-flex max-w-full flex-wrap items-center gap-1 rounded-xl bg-muted p-1", className)}>
      {options.map((option) => {
        const isActive = option.key === value;
        const itemClassName = cn(
          "disabled:cursor-not-allowed disabled:opacity-50 inline-flex min-h-10 items-center px-4 py-1.5 rounded-full text-sm font-medium transition-colors whitespace-nowrap sm:min-h-8",
          isActive ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
        );
        return option.href ? (
          <Link key={option.key} href={option.href} aria-current={isActive ? "page" : undefined} className={itemClassName}>
            {option.label}
          </Link>
        ) : (
          <button
            key={option.key}
            type="button"
            aria-pressed={isActive}
            disabled={disabled}
            onClick={() => onChange?.(option.key)}
            className={itemClassName}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
