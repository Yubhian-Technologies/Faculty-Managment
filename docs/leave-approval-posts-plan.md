# Plan: Leave Approval by Post (VWU)

Status: built on 31/12/2026, not yet deployed or configured. Instead of fixed approver names and label matching, rules are configured per college in **Settings > Leave Approval by Post**: any Principal or Vice Principal level post can be the approver, and any post can be set to Approved Automatically. The office unit head of the Library is named with its own rule, so no Library seat is needed, but the Library unit must have a head set. Applies to **leave only**. Short permission requests stay as they are today.

## 1. Required Routing

| Whose leave | Approver | Today |
|---|---|---|
| Office unit heads | Vice Principal | No separate rule. A head is routed by their role. |
| Vice Principal | Pro Vice Chancellor | Principal |
| HODs, Deans, Librarian and other college-level heads | Pro Vice Chancellor | HODs and role heads go to the Vice Principal stage (the Principal can also decide) |
| Vice Chancellor, Pro Vice Chancellor, Registrar | Approved automatically | Works for the Vice Chancellor only |

## 2. What VWU's Data Shows (read on 31/12/2026)

| Post | Holder | How it is set up |
|---|---|---|
| Vice Chancellor | Dr. K V N Sunitha | Principal seat labelled "Vice Chancellor" |
| Principal | Dr. G Srinivasa Rao | Principal seat |
| Pro Vice Chancellor | Dr. G Srinivasa Rao | **Vice Principal** seat labelled "Pro Vice Chancellor" |
| Registrar | Dr. Pericharla Srinivasaraju | **Vice Principal** seat labelled "Registrar" |
| Vice Principal | Mr. Penmetsa V Rama Raju | Vice Principal seat |
| Dean (Academics) | Dr. Purushothama Raju Vatsavai | Academics seat |
| Examcell (Academics), Exam Cell | Dr. SN Raju Kalidindi | Academics and Exam Cell seats |
| R&D | Dr. Gorinta Srinivasa Raju | R&D seat |
| Librarian | Kosaraju Chandrasena | Supporting staff in the Library unit, **no seat** |

Findings:

- The Pro Vice Chancellor's and Registrar's leave is **not** auto approved today, because automatic approval only looks at Principal seats.
- "Pro Vice Chancellor" cannot be picked as an approver. The choices are Head of Department, Principal, Vice Principal and Management.
- The Librarian has no seat, so the system cannot tell that they head the Library.
- No head is set for RAAC, STI Hub or VDL.

## 3. Design

The settings screen already exists: **Settings > Leave Approval Routing**, saved per college. Extend it instead of building a new one.

### 3.1 New Approver Choices

- Add **Pro Vice Chancellor**, **Vice Chancellor** and **Registrar**, offered only where the college has that post.
- Store the request with an existing pending status plus an `approverPost` field. Only the holder of that post decides it. Everyone else, **including the Vice Chancellor**, sees it read only, "With Pro Vice Chancellor". This follows how Functional Unit heads work today and avoids a new status.
- If the post is vacant, the request goes to the Principal. There is no other backup: while the Pro Vice Chancellor is away, their requests wait.
- Save these choices apart from the current `leaveApprovalRouting` setting, which short permissions and event requests also read. They stay unchanged.

### 3.2 New Requester Rows

- **Office Unit Head** (default: Vice Principal): heads of College Office, RAAC, STI Hub, VDL and other units. The Exam Cell and Library heads are college-level heads and go to the Pro Vice Chancellor.
- **Vice Chancellor**, **Pro Vice Chancellor**, **Registrar** (default: Approved Automatically).
- The existing rows for HOD, Vice Principal, Academics (Deans), R&D, Library and Exam Cell stay.

### 3.3 Approved Automatically

- Make it a choice on the three leadership rows.
- Recognise the post by its label on either a Principal or a Vice Principal seat. This fixes Pro Vice Chancellor and Registrar without giving them more access.
- Substitutes, if any, still accept first. "Other" leave still needs an approver to mark it paid or unpaid.

### 3.4 A Person With Several Posts

The most senior post decides the route: Vice Chancellor / Pro Vice Chancellor / Registrar, then Vice Principal, then HOD / Dean / college-level head, then Office Unit Head.

## 4. Build Steps

| Step | Work | Main files |
|---|---|---|
| 1 | Routing rules: new approvers, new rows, automatic choice, seniority | `lib/leave/approvalRouting.ts`, `types/leave.ts`, `types/core.ts` |
| 2 | Find post holders and office unit heads; stamp `approverPost` | `lib/leave/leaveTarget.ts`, `lib/roles/leadershipPosts.ts` |
| 3 | Automatic approval for Vice Principal seats with a leadership label | `lib/leave/autoApprove.ts` |
| 4 | Who may see and decide; notifications | `api/leave/applications`, approval queues, dashboard counts |
| 5 | Settings card rows and choices | `components/leave/LeaveApprovalRoutingCard.tsx` |
| 6 | Move waiting requests when routing is saved | `lib/leave/rerouteWaiting.ts` |
| 7 | Tests, then update `.claude/rules/leave-approval-routing.md` | `lib/leave/*.test.ts` |

Other colleges keep today's behaviour until they change their settings.

After deployment, for VWU:

1. Set the routing as in section 1.
2. Give the Librarian the Library seat (or name them head of the Library unit).
3. Set heads for the other office units.
4. Submit one test request for each row and check who receives it.

## 5. Decisions Taken

| Question | Decision |
|---|---|
| Exam Cell and Library heads | Approved by the Pro Vice Chancellor |
| Short permission requests | Not part of this change |
| Can the Vice Chancellor decide requests sent to the Pro Vice Chancellor? | No |
| HODs' leave | Goes to the Pro Vice Chancellor, no longer the Vice Principal |

Note: Dr. G Srinivasa Rao is both Principal and Pro Vice Chancellor, so "to the Pro Vice Chancellor" reaches the same person as "to the Principal" today. The separate choice matters when the two posts have different holders.
