"use client";

import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";

/** A back arrow for the top left of a page: goes to the previous screen, or to `fallbackHref` when the page was opened directly. */
export function BackButton({ fallbackHref, label = "Back" }: { fallbackHref: string; label?: string }) {
  const router = useRouter();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="-ml-2 mb-2 gap-1.5 text-muted-foreground"
      aria-label={label}
      onClick={() => (window.history.length > 1 ? router.back() : router.push(fallbackHref))}
    >
      <ArrowLeft className="h-4 w-4" />
      {label}
    </Button>
  );
}
