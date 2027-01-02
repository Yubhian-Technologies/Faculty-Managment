"use client";

import Link from "next/link";
import { BookOpen, CalendarClock, ChevronRight, ClipboardCheck, Undo2 } from "lucide-react";
import { useAuthStore } from "@/store/authStore";
import { useOfficeUnitWork } from "@/hooks/useOfficeUnitWork";

// Home page links to a person's office unit work: the library desk (Library unit staff) and Unit Approvals (a unit's
// head, or the College Office where a unit sends it leave). Shows nothing for anyone else.
export function UnitWorkLinks() {
  const user = useAuthStore((s) => s.user);
  const { data } = useOfficeUnitWork();
  if (!data) return null;
  const links = [
    ...(user?.role === "COLLEGE_STAFF"
      ? [
          { module: "books", href: "/library/books", label: "Books", icon: BookOpen },
          { module: "loans", href: "/library/loans", label: "Loans", icon: Undo2 },
          { module: "reservations", href: "/library/reservations", label: "Reservations", icon: CalendarClock },
        ].filter((l) => data.libraryModules.includes(l.module))
      : []),
    ...(data.approves.length || data.heads.length ? [{ href: "/unit-approvals", label: "My Unit", icon: ClipboardCheck }] : []),
  ];
  if (links.length === 0) return null;
  return (
    <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {links.map(({ href, label, icon: Icon }) => (
        <li key={href}>
          <Link href={href} className="flex items-center gap-3 rounded-lg border bg-card p-4 transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className="rounded-md bg-primary/10 p-2 text-primary"><Icon className="h-5 w-5" /></span>
            <span className="flex-1 font-medium text-foreground">{label}</span>
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
