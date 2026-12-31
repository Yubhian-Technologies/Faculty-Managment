import { useRouter } from "next/navigation";

/** Return to the page the user came from; opened directly, go to `fallbackHref` (same rule as shared/BackButton). */
export function useGoBack(fallbackHref: string) {
  const router = useRouter();
  return () => {
    const nav = (window as { navigation?: { canGoBack?: boolean } }).navigation;
    if (nav?.canGoBack) router.back();
    else router.push(fallbackHref);
  };
}
