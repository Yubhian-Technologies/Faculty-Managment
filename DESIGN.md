# DESIGN.md

The UI constraint file. Follow it for every new or changed screen. It records what the app already does (`src/app/globals.css`, `src/components/ui/*`), so new screens match existing ones. If a rule must change, change this file first, then the code.

Stack: Tailwind CSS v4 (tokens in `@theme inline`), shadcn-style components in `src/components/ui`, Public Sans (`--font-public-sans`). The app is light only; there is no dark theme.

## 1. Color tokens

Use the semantic tokens only. Never write a raw hex, `rgb()` or an arbitrary `bg-[#...]` in a page or component.

| Role | Token (Tailwind class) | Value |
|---|---|---|
| Page background | `background` (`bg-background`) | `#ffffff` |
| Surface / card | `card` (`bg-card`), `popover` | `#ffffff` |
| Subtle surface (table header, zebra, hover) | `muted` / `secondary` / `accent` | `#f8fafc` / `#f1f5f9` |
| Primary accent (actions, links, focus, selected) | `primary` (`bg-primary`, `text-primary`) | `#1d4ed8` |
| Text, primary | `foreground` (`text-foreground`) | `#0f172a` |
| Text, muted (help text, captions, column headers) | `muted-foreground` | `#64748b` |
| Borders and inputs | `border`, `input` | `#e2e8f0` |
| Destructive (delete, errors) | `destructive` | `#dc2626` |
| Focus ring | `ring` | `#1d4ed8` |

Rules:
- **One accent.** `primary` is the only brand color. Do not add a second accent, gradients or decorative color fills. A scroll-fade (`from-background to-transparent`) that hints at hidden content is allowed; it is not decoration.
- **Two text shades.** `text-foreground` and `text-muted-foreground`. Do not use `text-slate-*`, `text-gray-*` or `text-black` for new text.
- **Status color is meaning, not decoration.** Success / warning / info / error use the `Badge` variants (or a tinted `-50` background with a `-200` border and `-800` text of green / amber / red; "info" uses `primary`: `border-primary/20 bg-primary/10 text-primary`). Never a solid fill such as `bg-emerald-600 text-white` and always carry a text label, never color alone.
- Hover and selected states use `bg-accent` or `bg-primary/10`, not a new color.
- **Chart series** are the one place for more hues: the `chart-*` tokens, in their fixed order - On Time `bg-chart-on-time` (the primary), Late `bg-chart-late`, Absent `bg-chart-absent`, Leave `bg-chart-leave`. Used only as marks with a text legend and the counts beside them, never for text, buttons or surfaces.
- Existing exceptions (leave them; do not copy them): the `.qual-card` per-level tints (faculty education forms) and the landing page / Theatre effects in `globals.css`.

## 2. Spacing scale (4px / 8px grid)

Allowed Tailwind steps for padding, margin and gap: `1` (4px), `2` (8px), `3` (12px), `4` (16px), `6` (24px), `8` (32px), `12` (48px). Half steps (`0.5`, `1.5`, `2.5`) only inside compact controls (badges, icon buttons). No arbitrary values (`p-[13px]`).

| Place | Spacing |
|---|---|
| Page container | `p-4 sm:p-6` |
| Gap between page sections | `space-y-6` |
| Card padding | `p-4` (dense) or `p-6` (default, matches `CardHeader` / `CardContent`) |
| Gap between cards in a grid | `gap-4` |
| Form field to field | `space-y-4` (label to input `space-y-2`) |
| Button row | `gap-2` |
| Icon next to text | `gap-2` |
| Table cell | `px-3 py-2` (dense) or `px-4 py-3` |

Mobile first: every screen must work at 360px wide. Stack with `grid-cols-1`, add columns at `sm:` / `lg:`.

## 3. Typography hierarchy

Font: Public Sans only (`font-sans`). No other family.

| Use | Classes |
|---|---|
| Page title | `text-2xl font-semibold tracking-tight text-foreground` |
| Section header / card title | `text-lg font-semibold tracking-tight` (`CardTitle`) |
| Sub-section header | `text-base font-medium` |
| Body | `text-sm text-foreground` |
| Label | `text-sm font-medium` |
| Help text, caption, column header | `text-xs text-muted-foreground` |
| Big number (KPI) | `text-2xl font-semibold tabular-nums` (`text-3xl` only for a hero stat) |

Rules:
- Sizes: nothing below `text-xs` (12px). No `text-[10px]` / `text-[11px]`.
- Weights: `font-normal`, `font-medium`, `font-semibold` only. No `font-bold` / `font-black`.
- Numbers in tables and stat tiles use `tabular-nums`.
- Title Case for titles, menus, tabs, buttons, column headers and labels; sentence case for descriptions and messages. Wording rules live in CLAUDE.md "UI language".

## 4. Borders over shadows

- Surfaces are separated with a 1px border: `border` (token `border`). Cards: `rounded-xl border bg-card` (the `Card` component).
- Shadows: `shadow-sm` at most, only on cards and primary buttons (already built into `Card` / `Button`). No `shadow-md`, `shadow-lg`, `shadow-xl`, and no colored or glow shadows. A sticky bottom action bar uses `border` + `bg-background`, not a shadow.
- Overlays (dialog, popover, dropdown) may use the component's own built-in shadow. Do not add more.
- Dividers inside a card: `border-t` / `divide-y`, not extra background blocks.
- Radius: `rounded-md` for controls (buttons, inputs, selects, badges), `rounded-xl` for cards and panels, `rounded-full` for avatars and pills. Not `rounded-2xl` or `rounded-3xl` on new work.

## 5. Components: use these, do not hand-roll

- Use `src/components/ui/*` (`Button`, `Card`, `Input`, `Select`, `Badge`, `Dialog`, `Textarea`, `Checkbox`, `Switch`, ...). No raw `<select>`: use `Select`, which cannot take an empty item value, so pass an "all" marker (e.g. `"__ALL__"`) and map it back to `""`. Dialogs keep the component's own radius. Do not restyle one with a long `className` override; add a variant instead.
- Tables use `src/components/shared/DataTable.tsx` (do not change it without permission, see CLAUDE.md).
- Dates: `<Input type="date">` only (renders the DD/MM/YYYY field). Dates shown to people: `formatDate` / `dmy`.
- Toasts through `useToast()`.
- Icons: `lucide-react`, `size-4` inside buttons and text, `size-5` for section icons. One icon style per screen.

## 6. States every screen must have

- **Loading:** `animate-shimmer` skeleton in the shape of the content, not a lone spinner on an empty page.
- **Empty:** one line saying what is missing plus the next action (a button), centered in the card, `text-sm text-muted-foreground`.
- **Error:** inline message `text-sm text-destructive`, worded per CLAUDE.md ("Unable to [verb] [object]. ..."). A whole screen or section that could not load uses `ErrorState` (says what failed, with Try Again).
- **Illustrations:** a whole-screen or whole-card empty or error state may show one unDraw drawing: `<EmptyState art="books" />` (`components/shared/Illustration.tsx`, which loads it from the unDraw CDN and recolours it to `primary`). Add new drawings to its list; never in tables, headers, or beside data.
- **Disabled:** `disabled:opacity-50` (built into the components); say why in help text when it is not obvious.
- **Focus:** the global `:focus-visible` ring; never `outline-none` without a replacement ring.

## 7. Layout

- Content width: full width of the dashboard shell; text-heavy pages cap at `max-w-3xl`, forms at `max-w-2xl`. A form with a reference panel beside it may use the full width: two columns from `xl`, panel stacked above the form below it.
- One primary button per screen area (`Button` default). Secondary actions are `outline` or `ghost`; destructive is `destructive` and confirms first.
- Touch targets at least 40px high on mobile (`h-10`).
- Wide tables scroll inside their card (`overflow-x-auto`), never the whole page.

## 8. Surface ladder (depth without shadows)

Borrowed from Linear's approach (depth from stepped surfaces and hairlines, not shadows), translated to our light theme. Go up one level at a time; never skip a level.

| Level | Use | Classes |
|---|---|---|
| 0 | Page | `bg-background` |
| 1 | Card, panel, table container | `bg-card border rounded-xl` (`Card`) |
| 2 | Inside a card: table header, filter bar, stat tile, selected row, code / note block | `bg-muted` (add `border` when it holds content) |
| 3 | Floating: dropdown, popover, dialog, toast | component's own built-in style (border + its shadow) |
| Focus | Keyboard focus on any control | global 2px `ring`; buttons add `ring-offset-2` |

- Emphasis (a featured or hovered card) = a stronger border, `hover:border-foreground/20`, never a bigger shadow or a color fill.
- Do not nest a level 1 card inside a level 1 card; use level 2 inside.
- One hairline weight: 1px `border`. Do not mix 2px borders except for a selected-state accent (`border-primary`).

## 9. Component states

Every interactive element has all of these. The `ui/*` components already do; a hand-built element must match.

| Component | Default | Hover | Pressed / Selected | Focus | Disabled |
|---|---|---|---|---|---|
| Primary button | `bg-primary text-primary-foreground` | `bg-primary/90` | `bg-primary/80` | ring 2px + offset 2px | `opacity-50`, no pointer events |
| Secondary button | `bg-secondary` | `bg-secondary/80` | `bg-secondary/70` | same | same |
| Outline button | `border border-input bg-background` | `bg-accent` | `bg-accent` + `text-accent-foreground` | same | same |
| Ghost / tertiary | transparent | `bg-accent` | `bg-accent` | same | same |
| Destructive button | `bg-destructive` | `bg-destructive/90` | `bg-destructive/80` | same | same |
| Text input / select | `border border-input bg-background rounded-md` | `border-foreground/30` | n/a | `ring` 2px, border stays | `bg-muted`, `opacity-50`, `cursor-not-allowed` |
| Input with error | `border-destructive` | same | n/a | ring stays `ring` | n/a |
| Tab | muted text | `text-foreground` | `text-foreground` + 2px `border-primary` underline (or `bg-accent` pill) | ring | `opacity-50` |
| Table row | `bg-card` | `bg-muted` | selected: `bg-primary/10` | ring on the row's action | n/a |
| Card that is a link | `Card` | `hover:border-foreground/20` | n/a | ring | n/a |
| Status badge | `Badge` pill, `px-2 py-0.5 text-xs` | none | none | n/a | n/a |

- Input padding `px-3 py-2`, control height `h-10`, radius `rounded-md`.
- Validation: an error shows red border, a `text-xs text-destructive` message under the field, and (for forms) a summary at the top. Required fields end the label with `*`.
- Buttons: `px-4 py-2 text-sm font-medium`, one icon at most, label in Title Case.
- A selected state is never color alone: add a check, underline or weight change.

## 10. Do and Don't

**Do**
- Keep the white page and the one blue accent; let content and structure carry the screen.
- Use `primary` sparingly: the main action, links, focus, selected state. One primary button per area.
- Pair `font-semibold` headings with `font-normal` body; pair a `text-xs text-muted-foreground` caption with every value that needs context.
- Use `bg-muted` bands and `border` lines to group, in the order of section 8.
- Lead a dashboard with its key numbers, then the detail table.
- Reuse `ui/*` components and existing shared components before writing a new one.

**Don't**
- Don't use a solid color fill for a status badge (`bg-emerald-600 text-white`); use the tinted style.
- Don't use `primary` as a large fill (hero blocks, full-width banners, card backgrounds).
- Don't add a second accent, gradients, glass, glow, or decorative illustrations to working screens. An illustration belongs only in a state with nothing else to show (section 6).
- Don't use `shadow-md` or larger, `rounded-2xl` or larger, `font-bold`, or `text-slate-*` / `text-gray-*`.
- Don't put a pill shape on primary buttons (pills are for badges and tab toggles).
- Don't signal status by color alone.
- Don't build a new modal, table, date picker or toast; use the shared one.
- Don't add pure black (`#000`) text or surfaces; text is `foreground`.

## 11. Responsive behavior

Tailwind breakpoints only: `sm` 640, `md` 768, `lg` 1024, `xl` 1280. Design at 360px first.

| Width | Behavior |
|---|---|
| < 640 (phone) | Single column. Sidebar is a drawer. Tables scroll inside their card or collapse to stacked rows. Actions go full width (`w-full sm:w-auto`). Tab strips scroll (`no-scrollbar`) |
| 640 - 1023 | Two-column grids (`sm:grid-cols-2`). Forms stay single column up to `max-w-2xl` |
| 1024 - 1279 | Three or four stat tiles per row (`lg:grid-cols-3` / `4`). Sidebar fixed |
| >= 1280 | Same layout; content keeps the shell width, text-heavy pages keep `max-w-3xl` |

- Touch targets at least 40px on mobile (`min-h-10` / `h-10`), including text links and tab chips; icon-only buttons at least `size-10` on mobile, with an `aria-label`. They may shrink at `sm:` and up.
- Images and photos keep their aspect ratio (`object-cover` in a fixed-ratio box); never stretch.
- Dialogs on phones fit the screen with their own scroll; the primary action stays visible.
- Never rely on hover for information; anything shown on hover must also be reachable by tap or focus.

## 12. Prompt guide for agents

Quick reference when generating a screen. Name tokens, not colors.

- **Page:** `div.p-4.sm:p-6.space-y-6` > title `h1.text-2xl.font-semibold.tracking-tight` + caption `p.text-sm.text-muted-foreground` > content.
- **Stat tile:** `Card` (`p-4`), label `text-xs text-muted-foreground`, number `text-2xl font-semibold tabular-nums`.
- **Form card:** `Card` > `CardHeader` (`CardTitle`, `CardDescription`) > `CardContent` with `space-y-4`; fields are `Label` + `Input` with `space-y-2`; footer button row `flex justify-end gap-2`, `outline` Cancel then default Save.
- **Table card:** `Card` containing `DataTable`; filter bar above in a `bg-muted` band, `p-3 gap-2`.
- **Empty state:** centered `text-sm text-muted-foreground` line + one `Button`.
- **Ready-to-use prompts:**
  - "Build the [screen] following DESIGN.md: semantic tokens only, spacing from section 2, type from section 3, surface levels from section 8, all states from section 9, checked at 360px."
  - "Restyle [component] to DESIGN.md without changing behavior or API calls."

## 13. Keeping this file honest

- Reference: the structure of sections 8 - 12 follows the Linear design analysis at getdesign.md (an independent, unofficial analysis, not affiliated with Linear). Only the ideas were taken (surface ladder, hairlines over shadows, one scarce accent, states and responsive rules). Its dark theme, colors, fonts and marketing patterns are not used here.
- Change one token or rule at a time, and change this file in the same pull request as the code.
- When a screen needs something this file does not cover, add the rule here after the screen is approved.

## 14. Checklist before you finish a screen

1. No raw hex, no `slate-*` / `gray-*` text, no arbitrary pixel values.
2. Spacing only from the scale in section 2.
3. Title, header, body, label and caption match section 3.
4. Borders, not shadows; radius per section 4; surface levels per section 8.
5. Every interactive element has the states in section 9.
6. Loading, empty and error states present.
7. Nothing from the Don't list in section 10.
   Quick scan: `grep -nE "shadow-(md|lg|xl)|rounded-(2xl|3xl)|text-\[1[01]px\]|font-bold|(text|bg|border)-(slate|gray)-|<select"` over the files you touched.
8. Checked at 360px, 768px and 1280px (section 11).

## 15. Layout mechanics (no overflow, no one-sided gaps)

Every screen fills its card edge to edge and nothing leaves it.

- **`min-w-0` on text holders.** Every flex or grid child that holds text carries `min-w-0` (a flex child never shrinks below its content otherwise). Long names use `truncate` with a `title`, or `line-clamp-2 break-words`. Never clip silently.
- **Rows use `FormRow`** (`ui/form-row.tsx`): text side and control side as `grid-cols-[minmax(0,1fr)_minmax(0,20rem)]` from `sm`, one column below. Do not put a fixed-width label beside a flexible control, and do not leave a row half empty: if a side has nothing to show, the other takes the full width.
- **Fields in a form** sit in `grid grid-cols-1 sm:grid-cols-2 gap-4`; a lone field spans both columns.
- **Dropdowns and pickers.** A menu is at least as wide as its trigger, at least `min-w-72` when items carry a hint, and never wider than the screen (`max-w-[calc(100vw-2rem)]`). An item shows its name on the first line and its hint (department, ID) on the second, never side by side. A picker with more than ~8 options is searchable (`PersonSearchSelect`).
- **Floating UI never covers its own trigger's neighbours' labels:** it opens below (or above) the trigger and stays inside the viewport.
- **No horizontal page scroll** at 360, 768 or 1280 px. The Playwright check `tests/e2e/ui/overflow.spec.ts` enforces it.
- Chips and badges are tinted (section 1), `text-xs` minimum, and wrap inside their row.

## 16. Filters and loading

- **One pattern: `FilterBar` + `FilterField`** (`ui/filter-bar.tsx`): a `bg-muted` band, `flex flex-wrap gap-3`, each filter a label above a control with a stable width (`sm:w-56`), Apply / Reset at the end of the row.
- **A result line** under the filters says what is shown ("Showing faculty from CSE", "12 faculty free"). It is a fact, never "Use the filters above".
- **Loading keeps the layout.** While data loads, the filter bar stays, the list shows a shimmer in the shape of its rows (section 6), and `aria-busy` is set. A filter that loads data shows its own "Loading…" state; the old list is not blanked.
- **Reset** appears only when a filter is active.
- **Load button.** When two or more filters feed one request, they edit a draft and the request waits for Load (`hooks/useAppliedFilters` + `shared/LoadButton`). A search box that queries the server keys the request on `hooks/useDebouncedValue`. Single pickers, tabs and week arrows act at once.
- **Year and Semester options** come from `lib/academic/format`: `yearOptionLabel` ("I Year"), `semesterOptionLabel` ("Semester I", when Year is a separate filter), `yearAndSemesterOptionLabel` ("II Year - Semester I", when it is not). The "all" option is Title Case ("All Departments").
- Filters that change what a user can pick (like the substitute department) keep a current choice in the list, so changing a filter never wipes a choice.

## 17. Copy: say what it does

- Every label, hint and empty message carries a fact: a count, a date, a name, or a consequence. If removing the sentence loses nothing, remove it.
- One short sentence per idea; no sentence over about 20 words in help text. Put the rule first, the exception second.
- Banned filler: "Please note", "Kindly", "Simply", "Easily", "Seamlessly", "Powerful", "Streamline", "Effortlessly", "Leverage", "Robust", "In order to", "Don't worry". Banned vague nouns for a thing the app has a name for: "item", "entry", "data" (name it: "period", "request", "faculty member").
- State the result, not the mechanism: "Takes this lab. Attendance only." not "The substitute will be able to mark attendance only for this lab".
- Full stops end sentences; a label has none. No " - " as a sentence break (use a full stop). No "!".
- Wording rules for errors and success stay in CLAUDE.md "UI language". A concept has one name everywhere (Faculty, Substitute, Work Adjustment, Department).

## 18. Acceptance for a screen (in addition to section 14)

1. 360 / 768 / 1280 px: no horizontal page scroll, nothing clipped, every row fills its card.
2. Every dropdown open: inside the viewport, hints on a second line, nothing covers a neighbour's label.
3. Filters follow section 16; loading, empty and error states are present.
4. Copy follows section 17: no filler, every sentence carries a fact.
5. `npx vitest run src/lib/uiRules.test.ts` passes (the guard lists the screens already clean; add yours to its list).
