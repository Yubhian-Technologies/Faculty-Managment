"use client";

import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * A back arrow for the top left of a page. It always goes to the page's parent (`fallbackHref`), never one step back in
 * the browser history: that step can be the sign-in page, and landing there signs the person out.
 */
export function BackButton({ fallbackHref, label = "Back" }: { fallbackHref: string; label?: string }) {
  const router = useRouter();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="-ml-2 mb-2 gap-1.5 text-muted-foreground"
      aria-label={label}
      onClick={() => router.push(fallbackHref)}
    >
      <ArrowLeft className="h-4 w-4" />
      {label}
    </Button>
  );
}
