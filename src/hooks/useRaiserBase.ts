import { usePathname } from "next/navigation";

/** The Indents and Purchase Clearance pages are shared by HODs and the Library: which of the two this is. */
export function useRaiserBase(): "/hod" | "/library" {
  return usePathname().startsWith("/library") ? "/library" : "/hod";
}
