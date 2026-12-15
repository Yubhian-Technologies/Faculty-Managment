"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";

// Login page: which ID each kind of user types as Username. Keep it to one short line each, and in step with what
// sign-in really accepts (login/page.tsx, api/auth/employee-login).
const LOGIN_IDS: [who: string, id: string][] = [
  ["Faculty", "Employee ID or College Email"],
  ["Student", "Regd. No"],
  ["Technical Staff", "Mobile No or Employee ID"],
  ["Non-Technical Staff", "Mobile No"],
  ["Office / Admin", "Email Address"],
];

export function LoginIdGuide() {
  const [open, setOpen] = useState(false);

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls="login-id-guide"
        className="flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        suppressHydrationWarning
      >
        Which ID should I use?
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <ul id="login-id-guide" className="mt-2 divide-y rounded-md border bg-muted/40 px-3 text-xs">
          {LOGIN_IDS.map(([who, id]) => (
            <li key={who} className="flex items-baseline justify-between gap-3 py-2">
              <span className="text-muted-foreground">{who}</span>
              <span className="text-right font-medium text-foreground">{id}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
