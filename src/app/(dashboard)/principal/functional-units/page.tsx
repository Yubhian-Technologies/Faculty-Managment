"use client";

import { useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { FunctionalUnitsHome } from "@/components/functionalUnits/FunctionalUnitsHome";
import { UnitRequestsInbox } from "@/components/functionalUnits/UnitRequestsInbox";
import { cn } from "@/lib/utils";

// Principal / VP / College Admin: Approvals (requests to add this college's people to a unit) and College Units (the
// college's own Functional Units - Exam Cell, Library, R&D ... - made and run here).
type Tab = "approvals" | "units";

export default function PrincipalFunctionalUnitsPage() {
  const [tab, setTab] = useState<Tab>(() => (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("tab") === "units") || (typeof window !== "undefined" && new URLSearchParams(window.location.search).has("unit")) ? "units" : "approvals");
  const pick = (t: Tab) => {
    setTab(t);
    window.history.replaceState(null, "", t === "units" ? "?tab=units" : window.location.pathname);
  };
  return (
    <div className="space-y-5">
      <div className="flex gap-1 border-b">
        {([["approvals", "Approvals"], ["units", "College Units"]] as const).map(([k, label]) => (
          <button key={k} type="button" onClick={() => pick(k)}
            className={cn("-mb-px border-b-2 px-4 py-2 text-sm font-medium", tab === k ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
            {label}
          </button>
        ))}
      </div>
      {tab === "approvals" ? <UnitRequestsInbox /> : (
        <div className="space-y-5">
          <PageHeader title="College Units" description="The college's offices that work as Functional Units (Exam Cell, Library, R&D ...): their head decides their members' leave, permissions and attendance." />
          <FunctionalUnitsHome api="/api/college/functional-units" college embedded />
        </div>
      )}
    </div>
  );
}
