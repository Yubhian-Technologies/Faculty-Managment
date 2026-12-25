// Column classes for the R&D review tables.
//
// DataTable keeps every cell on one line, so one long title stretched the whole
// table and pushed View / Approve / Reject off the right edge, where a reviewer
// had to scroll sideways to reach them. These are passed as a column's
// `className` (it overrides the cell's no-wrap):
//
//   WRAP_CLASS    - long text wraps within a sensible width instead of widening the table
//   TIGHT_CLASS   - narrower padding and a smaller cap, for rows of short codes (researcher IDs)
//   ACTIONS_CLASS - the actions column stays pinned to the right edge, so the
//                   buttons are always in view whatever the width of the rest

export const WRAP_CLASS = "whitespace-normal max-w-[18rem]";
export const TIGHT_CLASS = "whitespace-normal break-all px-2 max-w-[9rem]";
export const ACTIONS_CLASS = "sticky right-0 z-[1] bg-background shadow-[-8px_0_8px_-8px_rgba(0,0,0,0.2)]";
