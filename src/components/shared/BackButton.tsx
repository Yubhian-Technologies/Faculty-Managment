"use client";

import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Returns to the page the user came from, as they left it (tab and filters are
 * in its URL). With nothing to go back to - the page was opened directly - it
 * goes to `fallbackHref`.
 */
export function BackButton({ fallbackHref }: { fallbackHref: string }) {
  const router = useRouter();

  function goBack() {
    // canGoBack is true only for an earlier page of this site, unlike history.length.
    const nav = (window as { navigation?: { canGoBack?: boolean } }).navigation;
    if (nav?.canGoBack) router.back();
    else router.push(fallbackHref);
  }

  return (
    <Button type="button" variant="outline" size="sm" onClick={goBack} className="shrink-0">
      <ArrowLeft className="mr-1 h-4 w-4" />Back
    </Button>
  );
}
