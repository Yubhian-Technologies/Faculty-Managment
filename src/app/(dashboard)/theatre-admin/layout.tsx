import type { ReactNode } from "react";
import { TheatreShell } from "@/components/theatre/TheatreShell";

export default function TheatreAdminLayout({ children }: { children: ReactNode }) {
  return <TheatreShell home="/theatre-admin">{children}</TheatreShell>;
}
