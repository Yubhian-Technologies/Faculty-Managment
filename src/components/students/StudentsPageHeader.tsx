import type { ReactNode } from "react";

// The one header every Students page uses (College Office, Principal, HOD).
//
//   Students
//   description
//   [ All | Strength | Promotion | Graduated ]      [ Semester Promotion ] [ Detained & Discontinued ] | [ Export ] [ Import ] [ Add Student ]
//
// Row 1 is the title. Row 2 is a toolbar: the view tabs on the left, the page's buttons on the right.
// `links` are shortcuts to other pages; `actions` change the list (Export / Import / Add). They sit in
// separate groups with a divider between, all buttons are the same size, and the tab pills are the same
// height as the buttons - so switching tabs never moves the title or the tabs, only the buttons on the
// right come and go.

interface StudentsPageHeaderProps {
  title?: string;
  description?: string;
  tabs: ReactNode;
  links?: ReactNode;
  actions?: ReactNode;
}

export function StudentsPageHeader({ title = "Students", description, tabs, links, actions }: StudentsPageHeaderProps) {
  return (
    <div className="mb-6 space-y-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">{title}</h1>
        {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      </div>

      {/* The buttons drop below the tabs when both don't fit on one line, rather than cutting the tabs off. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="max-w-full">{tabs}</div>
        {(links || actions) && (
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {links}
            {links && actions && <div className="mx-1 hidden h-6 w-px bg-border sm:block" aria-hidden />}
            {actions}
          </div>
        )}
      </div>
    </div>
  );
}
