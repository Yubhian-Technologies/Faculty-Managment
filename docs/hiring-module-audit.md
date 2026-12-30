# Hiring Module Audit: Design, Configurability and UI

Date: 2026-12-27. Scope: the college-scoped hiring flow. Based on reading the code and counting; the app was not run, so the UI findings come from the markup and need a check on screen.

Companion documents: `hiring-module-report.md` (flow and data) and `designs/hiring-module-redesign.md` (target architecture, which this audit supports).

## Verdict

| Area | Rating | In one line |
|---|---|---|
| SOLID | Weak | Only offers and appointment letters have a rules layer and a service. |
| Loose coupling | Weak | Route handlers do auth, rules, Firestore writes, notifications and audit together. |
| Configurability | Very weak | Only designations and offer terms are college settings. |
| UI clarity | Weak | No single picture of where a hire stands or what to do next. |

## 1. SOLID and coupling

The good example is `src/lib/hiring/offerRules.ts` (pure rules, tested) with `offerService.ts` (transaction and side effects). The rest should look like it.

| Principle | Finding |
|---|---|
| Single responsibility | `hiring-batches/[id]/route.ts` (about 560 lines) and `candidate-applications/[id]/route.ts` (about 410) each handle many unrelated actions through one PATCH. `hod/batches/[id]/page.tsx` is about 1,380 lines. |
| Open/closed | A new post type or stage means editing scattered `hiringMode === "ONLINE"` and `positionCategory === "SUPPORTING_STAFF"` checks. The missing category check in account creation was a result of this. |
| Liskov | No issue found; the module has little subtyping. |
| Interface segregation | One PATCH body carries the fields of five or six roles, then checks each field against the role. |
| Dependency inversion | Outside offers, routes call Firestore directly, so the phase machine and decisions cannot be tested without it. Neither has a test. |

Other coupling:

- `getUserName` is copied into the hiring route files.
- Notifications are written three ways: raw `add`, raw batch, and `lib/notify`.
- The phase order lives in the route, in each page's conditions and in `hiringPipeline.ts`.
- Four pipeline boards are near copies. College Accounts differs from Accounts by about 40 lines and Principal by about 100.

Rules the server still does not enforce:

- An HOD can create a batch for a request that is unapproved or belongs to another department, with one panel member (these checks run for HR only).
- The Principal can decide before the batch reaches final review.
- The open-post count is reduced at approval with a read then write, not a transaction.

## 2. Configurability

| Fixed in code today | Should be |
|---|---|
| Stages (demo, panel, negotiation) derived from mode and category | A stage list per post type and college |
| Seven batch phases and who may advance them | One transition table |
| Panel size (2), HOD on the panel (HR only) | College setting |
| Scoring criteria, defined separately in the evaluation and batch pages | A scorecard per post type |
| Student demo-rating questions | College setting |
| Who approves requests, plans and hires | Approver setting |
| Call letter text, built inside a page ("Faculty" for every post) | A template per post type |
| Onboarding order (offer, documents, appointment, account) | Part of the stage list |

Recommended shape: `colleges/{id}/settings/hiring` with defaults equal to today's behaviour, copied onto each request when it is raised so that a later change never alters a hire in progress. A full workflow builder is not recommended.

## 3. UI and UX

### Problems across the flow

1. **One thing, several names:** "Interview Session", "Interview Batch", "Interview Plan", "Panel Proposal"; "Vacancy" and "Hiring Request".
2. **Several stepper vocabularies:** the 5-stage board, the Office's 4 stages, 7 batch phases and 15 detailed statuses.
3. **Pages without a clear way in:** `/hod/setup` has no link to it. `/hod/shortlist`, `/hod/batches` and `/hod/vacancy` are reachable only through buttons inside other pages.
4. **Disabled buttons used as status text** ("Awaiting Principal Approval").
5. **Raw palette colors**, against `DESIGN.md`: 28 in the HOD batch page, about 20 each in the offers board and two pipeline boards.

### Page by page

| Page | Main problem | Change |
|---|---|---|
| HOD Hiring Pipeline | Cards mix stepper, candidate list and actions | One row per post: stage, what is waiting, on whom, one button |
| HOD New Hiring Request | Long form; offers Non-Technical posts the HOD does not own | Three steps: post, justification, review; filter designations |
| HOD batch detail | Every phase's cards on one very long page | Show the current step only; earlier steps collapsed to a summary |
| HOD new batch | Panel, candidates and schedule together | Steps: candidates, panel, schedule |
| Shortlist, Candidates | Two places to shortlist the same people | One candidate list inside the post, with screening there |
| Coordinator, Evaluation, Panel | Demo screen is offered for posts with no demo | Route by post type; one scoring screen |
| Principal negotiate and decisions | Two pages for one decision | One page per candidate: scores, salary, date, terms, decide |
| Office documents (three pages) | Department, request, then candidate drill-down | One onboarding list with a checklist per hire |
| Four pipeline boards | Copied code, small differences | One board component, actions passed in by role |
| Public pages (careers, bio-data, offer) | Bio-data form is one 870-line page | Sections with progress and a saved draft |

### Target layout for every post

```
Post: Assistant Professor, CSE                 Offline · Teaching
Request ─ Candidates ─ Interview ─ Decision ─ Onboarding
                       (current)
Waiting on: You          [Set Venue and Coordinator]
----------------------------------------------------------------
Current step's content only
Earlier steps (collapsed, one summary line each)
```

One status function supplies the stage, "waiting on" and the next action to every role's screen.

## 4. Suggested order

| # | Work | Why first |
|---|---|---|
| 1 | One vocabulary and one status function (stage, waiting on, next action) | Every screen depends on it |
| 2 | One shared pipeline board and post header; HOD screens on them | Largest visible gain; removes three copies |
| 3 | Domain rules and service for request, application and batch, with tests | Closes the unenforced rules |
| 4 | Principal, Office and public screens | Same pattern |
| 5 | College hiring settings | Needs the rules in one place first |

## Fixed on 2026-12-27

- A supporting staff hire now creates a `supportingStaff` record and a staff login, not a faculty record.
- A declined offer now reopens the post, frees the candidate and shows as "Offer Declined". A revised offer can still be sent while the post is open.

Records created before this date are not changed: supporting staff already hired as faculty, and posts already left filled by a declined offer, need a one-time cleanup.

## HOD screens rebuilt on 27/12/2026

- One status function (`src/lib/hiring/postStatus.ts`) gives a post's stage, who it waits on and the next action.
- One header (`src/components/hiring/PostHeader.tsx`) shows them on the pipeline and the interview page.
- The interview page shows the current step; everything else is collapsed under More Details.
- Still to do: the New Hiring Request form, the shortlist and candidate pages, the `/hod/batches` list, and the other roles' screens.
- The request form is now three steps (Post, Justification, Review); the shortlist, add-candidate and candidate pages show the post header. Non-Technical designations stay in the form, since no other role has a request screen.
