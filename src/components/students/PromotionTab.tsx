"use client";

import { ArrowRightLeft, ChevronsUp } from "lucide-react";
import { SemesterPromotionPanel } from "@/components/students/SemesterPromotionPanel";
import { StudentPromotionsPanel } from "@/components/students/StudentPromotionsPanel";
import { cn } from "@/lib/utils";

// The Promotion tab: the two kinds of promotion side by side, each saying what it does, with the
// chosen one's screen underneath. Both panels are the same ones the standalone pages use.

export const PROMOTION_MODES = ["semester", "year"] as const;
export type PromotionMode = (typeof PROMOTION_MODES)[number];

const OPTIONS: { key: PromotionMode; icon: typeof ChevronsUp; title: string; text: string }[] = [
  { key: "semester", icon: ArrowRightLeft, title: "Semester Promotion", text: "Move students to the next semester of the same year (I Sem to II Sem)." },
  { key: "year", icon: ChevronsUp, title: "Year Promotion", text: "Move a batch to the next year of study." },
];

export function PromotionTab({ mode, onModeChange }: { mode: PromotionMode; onModeChange: (mode: PromotionMode) => void }) {
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p className="text-sm font-medium">What do you want to promote?</p>
        <div role="radiogroup" aria-label="Type of promotion" className="grid gap-3 sm:grid-cols-2">
          {OPTIONS.map(({ key, icon: Icon, title, text }) => (
            <button key={key} type="button" role="radio" aria-checked={mode === key} onClick={() => onModeChange(key)}
              className={cn("flex items-start gap-3 rounded-2xl border bg-card p-4 text-left shadow-sm transition hover:border-primary", mode === key && "border-primary ring-1 ring-primary")}>
              <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-lg", mode === key ? "bg-primary text-primary-foreground" : "bg-primary/10 text-primary")}><Icon className="h-4 w-4" /></span>
              <span className="min-w-0">
                <span className="block font-semibold">{title}</span>
                <span className="mt-0.5 block text-sm text-muted-foreground">{text}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
      {mode === "semester" ? <SemesterPromotionPanel /> : <StudentPromotionsPanel showHeader={false} />}
    </div>
  );
}
