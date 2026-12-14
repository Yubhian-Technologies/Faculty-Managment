# Help Desk (Report an Issue)

Status: proposal, nothing built yet.

## 1. Goal

Every signed-in person except a student can report a problem in the app. All reports from every college and location arrive on one Help Desk dashboard. A Help Desk Admin adds members; members take tickets, change their status and send back a resolution.

## 2. People

| Who | Can do |
|---|---|
| Reporter (every staff, location and global role) | Raise a ticket, see own tickets, reply, confirm or reopen |
| Help Desk Member (`HELPDESK_AGENT`) | See all tickets, take one, reply, change status, resolve |
| Help Desk Admin (`HELPDESK_ADMIN`) | All of the above, plus add / deactivate members, reassign, reports |

- Students and class leaders (student logins) cannot report.
- Super Admin creates the one Help Desk Admin.
- Admin and members are global logins (`systemUsers/{uid}`), outside every college. They see tickets and nothing else in the app.

## 3. Reporting

A **Report Issue** button in the top bar, on every page. No menu entry per role.

| Field | Rule |
|---|---|
| Issue (title) | Required, 5-120 characters |
| Category | Required. Dropdown built from the reporter's own menu (Student Attendance, Leave ...), plus "Login / Account" and "Other" |
| Description | Required, 10-2000 characters |
| Photos | Optional, up to 3, PNG / JPEG, 5 MB each (shrunk in the browser first) |

Filled in automatically: reporter name, role, college / location, email, mobile, the page they were on (also pre-selects the category), browser / device, date and time.

Categories come from `getNavItemsForRoles`, so a new feature appears without maintaining a second list. The server checks the chosen category against the same function and stores the label with the ticket.

## 4. Ticket life cycle

```
OPEN --take--> IN_PROGRESS --resolve--> RESOLVED
                 ^    |
      reply      |    | ask reporter
                 |    v
               NEED_INFO
RESOLVED --reopen (within 7 days, with a reason)--> OPEN
```

- "Closed" is not stored: a RESOLVED ticket older than 7 days can no longer be reopened. No scheduled job.
- Resolving needs resolution text. A duplicate or "not a bug" is RESOLVED with that reason.
- Take is a transaction: the second person gets 409 "Already taken by <name>".
- Every change writes to the ticket's history (who, when, from, to).

## 5. Data

`helpdeskTickets/{id}` (top level, server access only)

```
number            "HD-20261214-007"
title, description, category { href, label }
photos[]          storage paths
reporter          { uid, name, role, collegeId, collegeName, locationId, email, mobile }
context           { page, userAgent }
status            OPEN | IN_PROGRESS | NEED_INFO | RESOLVED
assignee          { uid, name } | null
resolution        { text, byUid, byName, at } | null
thread[]          { byUid, byName, side: REPORTER | DESK, internal, text, at }   (max 100)
history[]         { action, byUid, byName, at, from, to }
createdAt, updatedAt, takenAt, resolvedAt
reporterUnread    true when the desk changed something the reporter has not opened
version
```

- `internal: true` notes are never returned to the reporter.
- `helpdeskCounters/{YYYYMMDD}` gives the ticket number.
- Members are ordinary `systemUsers` documents with a help desk role. No new collection.
- Photos are **private** (a screenshot may show student or payroll data), served only through an API that checks the caller is the reporter or the desk.

## 6. API

| Route | Who |
|---|---|
| `POST /api/helpdesk/tickets` (multipart) | Reporter |
| `GET /api/helpdesk/tickets?view=mine` | Reporter |
| `GET /api/helpdesk/tickets?status=&assignee=&collegeId=&category=` (paged) | Desk |
| `GET /api/helpdesk/tickets/[id]`, `.../photos/[n]` | That reporter, or desk |
| `POST /api/helpdesk/tickets/[id]` `{ action: TAKE, REPLY, ASK, RESOLVE, REOPEN, REASSIGN }` | By action |
| `GET/POST/PATCH /api/helpdesk/members` | Admin only |

Rules: the reporter's identity always comes from the session, never the request body. A reporter asking for someone else's ticket gets 404. At most 10 tickets per person per day.

## 7. Screens

- **Report Issue** dialog and **My Reports** (`/help`): all reporters.
- **Desk** (`/helpdesk`): counts (Open, Unassigned, In Progress, Waiting, Resolved Today), tabs Unassigned / Mine / All, filters by status, college, category, search by number.
- **Ticket**: details, photos, page and device, conversation, internal notes, actions.
- **Members** (admin): name, email, temporary password; reset password; deactivate (their open tickets return to Unassigned).
- **Insights** (admin, later): tickets by category and college, time to take, time to resolve.

## 8. How the reporter hears back

In-app notifications are paused in this app (`lib/notifications/liveFeed.ts`), so they cannot be relied on. Phase 1 shows an unread dot on Report Issue / My Reports. Email on "Need Info" and "Resolved" can use the existing SMTP setup.

## 9. Fit with the current code

New: `src/types/helpdesk.ts`, `src/lib/helpdesk/`, `src/app/api/helpdesk/**`, `/help` and `/helpdesk` pages, the dialog.

Existing files that change:

| File | Change | Note |
|---|---|---|
| `types/core.ts` | two global roles | protected file, needs permission |
| `layout/navConfig.ts` | menu for the two desk roles | protected file, needs permission |
| `proxy.ts` | paths for `/help`, `/helpdesk` | |
| `layout/TopBar.tsx` | Report Issue button | |
| `lib/auth/readOnlyAccess.ts` | resigned / retired may still report | open question 3 |
| `firestore.indexes.json` | status + createdAt, assignee + createdAt | deploy by hand |

The desk roles must not inherit, or be inherited for, any other dashboard. API guards enforce it and a test covers it.

No live listeners and paged lists only, to keep Firestore reads low.

## 10. Phases

1. Roles, members, raise a ticket, My Reports, desk list, take / reply / resolve.
2. Email, internal notes, reassign, reopen.
3. Insights, export.

## 11. Open questions (defaults used until answered)

1. Is the Help Desk Admin a separate login, or is Super Admin the admin? Default: separate.
2. Do members sign in with email and password? Default: yes.
3. May resigned / retired faculty report? Default: yes.
4. Should a Principal or HOD see the tickets raised by their college / department? Default: no.
5. Someone who cannot sign in cannot report. Is a public form on the login page needed? Default: not in phase 1.
