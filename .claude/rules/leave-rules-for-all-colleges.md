---
paths:
  - "src/app/*/super-admin/leave-policy/**"
  - "src/app/api/admin/settings/leave-policy/**"
---

# Leave rules for all colleges (Super Admin)

- `systemSettings/leavePolicy` = `GroupLeavePolicy` {rules: per leave type (same fields as a college's Leave Policy override), locked: per type the `LeaveRuleField`s locked ("reasons" = reasonOptions + allowCustomReason)}, set on Super Admin > **Leave Policy** (`/super-admin/leave-policy`, `LeaveTypeRulesCard mode="group"`, `GET/PUT /api/admin/settings/leave-policy`; history in `systemSettings/leavePolicy/history`; every college's Principal notified). Loaded via `loadGroupLeavePolicy` (60 s cache).
- Rule order (`resolveLeaveTypes` / `resolveLeaveType(overrides, code, group)` - every caller passes the group): built-in seed -> group values -> the college's own override, except LOCKED fields (the college's value is ignored; the group value, or the built-in default if the group gives none, stands). The college Leave Policy card shows locked rules read-only ("Set by Super Admin for all colleges") and unlocked group values as "Group default: ..."; `college/settings/general` PUT refuses a changed locked value (409, `lockedOverrideConflict`) and drops same-value ones.
- Days per year apply to balances created afterwards (`initBalancesForYear` never rewrites an existing year's balance); leaves already applied / approved never change.
