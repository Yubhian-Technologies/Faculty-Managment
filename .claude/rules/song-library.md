---
paths:
  - "src/lib/songs/**"
  - "src/components/songs/**"
  - "src/app/api/college/songs/**"
  - "src/app/(dashboard)/functional-units/songs/**"
---

# Song list (Radio Vishnu) for forum events

- **Idea:** the song desk lists the songs; whoever raises a forum event adds them from that list. Picking from the list is the approval - there is no accept / reject step and the event's approval route is unchanged.
- **Song desk:** the one campus Functional Unit with `songDesk: true` (location Administration > Functional Units > the unit > "Keeps the Song List"; top campus unit only, one per campus). Its head and members, and those of its sub-units, change the list (`lib/songs/desk.ts` `keepsSongList`, read from the unit and `functionalUnitOf`; the desk unit is cached 60 s per instance). Their menu gets **Song List** (`/functional-units/songs`, from `?view=exists` -> `songDesk`).
- **List:** `locations/{l}/songs/{id}` (title, album, artist, language, link; http(s) links only; the same title + album once). `GET/POST /api/college/songs`, `PATCH/DELETE /api/college/songs/[id]`; every college staff login reads.
- **Events:** the Songs tab of `CellEventForm` sends `songIds` (max 50); `raiseCellEvent` copies the songs into `payload.songs`, so later edits to the list never change a submitted event. Shown in `EventOverview`. Submitted events can't be edited (withdraw and raise again).
- Tests `lib/songs/songs.test.ts`.
