import type { ReactNode } from "react";
import { TheatreShell } from "@/components/theatre/TheatreShell";

export default function StudentShowsLayout({ children }: { children: ReactNode }) {
  return <TheatreShell home="/__none__">{children}</TheatreShell>;
}
