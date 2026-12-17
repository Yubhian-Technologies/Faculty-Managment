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

      {/* The buttons drop below the tabs when both don't fit on one line, rather than cutting the tabs off.
          On a phone the tabs are one row you swipe along, and the buttons sit in a two-column grid of equal buttons
          (a long label such as "Detained & Discontinued" wraps inside its button); from tablet width up they are
          the usual right-aligned row. */}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="min-w-0 max-w-full">{tabs}</div>
        {(links || actions) && (
          <div className="grid grid-cols-2 gap-2 sm:ml-auto sm:flex sm:flex-wrap sm:items-center sm:justify-end [&>*:not([aria-hidden=true])]:h-auto [&>*:not([aria-hidden=true])]:min-h-9 [&>*:not([aria-hidden=true])]:w-full [&>*:not([aria-hidden=true])]:justify-center [&>*:not([aria-hidden=true])]:whitespace-normal [&>*:not([aria-hidden=true])]:py-1.5 [&>*:not([aria-hidden=true])]:text-center sm:[&>*:not([aria-hidden=true])]:h-8 sm:[&>*:not([aria-hidden=true])]:min-h-0 sm:[&>*:not([aria-hidden=true])]:w-auto sm:[&>*:not([aria-hidden=true])]:whitespace-nowrap sm:[&>*:not([aria-hidden=true])]:py-0">
            {links}
            {links && actions && <div className="mx-1 hidden h-6 w-px bg-border sm:block" aria-hidden />}
            {actions}
          </div>
        )}
      </div>
    </div>
  );
}
