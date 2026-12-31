# Module 16: Faculty & Staff Records - Audit Report

**Owner:** Prasad (`lakshmi-prasad-1`)  
**Backup:** Pujya Nigama (`PujyaNigama26`)  
**Includes:** Faculty, supporting staff, designations, transfers, functional units, department office

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 168 |
| API routes | 65 |
| Firestore collections used | 55 |
| Test files | 93 |
| Tests passed / failed / skipped | 807 / 0 / 111 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `lakshmi-prasad-1` | 28% | 75 |
| `PujyaNigama26` | 23% | 72 |
| `GurunadaRao` | 13% | 57 |
| `rishikakarla` | 13% | 47 |
| `susmithareddy3112` | 8% | 21 |
| `sreenithyareddi` | 8% | 45 |
| `sivasubbu687-sys` | 4% | 19 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/academics/profile/[module]/edit`](../../src/app/%28dashboard%29/academics/profile/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/academics/profile/[module]`](../../src/app/%28dashboard%29/academics/profile/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/academics/profile`](../../src/app/%28dashboard%29/academics/profile/page.tsx) |  |  |  |  |
| [`/accounts/profile/edit`](../../src/app/%28dashboard%29/accounts/profile/edit/page.tsx) |  |  |  |  |
| [`/accounts/profile`](../../src/app/%28dashboard%29/accounts/profile/page.tsx) |  |  |  |  |
| [`/admin-office/profile/edit`](../../src/app/%28dashboard%29/admin-office/profile/edit/page.tsx) |  |  |  |  |
| [`/admin-office/profile`](../../src/app/%28dashboard%29/admin-office/profile/page.tsx) |  |  |  |  |
| [`/administration/colleges/[id]/people/new`](../../src/app/%28dashboard%29/administration/colleges/%5Bid%5D/people/new/page.tsx) |  |  |  |  |
| [`/administration/functional-units`](../../src/app/%28dashboard%29/administration/functional-units/page.tsx) |  |  |  |  |
| [`/administration/profile/edit`](../../src/app/%28dashboard%29/administration/profile/edit/page.tsx) |  |  |  |  |
| [`/administration/profile`](../../src/app/%28dashboard%29/administration/profile/page.tsx) |  |  |  |  |
| [`/class-leader/profile`](../../src/app/%28dashboard%29/class-leader/profile/page.tsx) |  |  |  |  |
| [`/college-accounts/profile/[module]/edit`](../../src/app/%28dashboard%29/college-accounts/profile/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/college-accounts/profile/[module]`](../../src/app/%28dashboard%29/college-accounts/profile/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/college-accounts/profile`](../../src/app/%28dashboard%29/college-accounts/profile/page.tsx) |  |  |  |  |
| [`/college-office/faculty/[id]/edit`](../../src/app/%28dashboard%29/college-office/faculty/%5Bid%5D/edit/page.tsx) |  |  |  |  |
| [`/college-office/faculty/college-email-import`](../../src/app/%28dashboard%29/college-office/faculty/college-email-import/page.tsx) |  |  |  |  |
| [`/college-office/faculty/import`](../../src/app/%28dashboard%29/college-office/faculty/import/page.tsx) |  |  |  |  |
| [`/college-office/faculty/new`](../../src/app/%28dashboard%29/college-office/faculty/new/page.tsx) |  |  |  |  |
| [`/college-office/faculty/office-only`](../../src/app/%28dashboard%29/college-office/faculty/office-only/page.tsx) |  |  |  |  |
| [`/college-office/faculty`](../../src/app/%28dashboard%29/college-office/faculty/page.tsx) |  |  |  |  |
| [`/college-office/faculty/transfer`](../../src/app/%28dashboard%29/college-office/faculty/transfer/page.tsx) |  |  |  |  |
| [`/college-office/non-technical-staff/[id]/[module]/edit`](../../src/app/%28dashboard%29/college-office/non-technical-staff/%5Bid%5D/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/college-office/non-technical-staff/[id]/[module]`](../../src/app/%28dashboard%29/college-office/non-technical-staff/%5Bid%5D/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/college-office/non-technical-staff/[id]/credentials`](../../src/app/%28dashboard%29/college-office/non-technical-staff/%5Bid%5D/credentials/page.tsx) |  |  |  |  |
| [`/college-office/non-technical-staff/[id]/edit`](../../src/app/%28dashboard%29/college-office/non-technical-staff/%5Bid%5D/edit/page.tsx) |  |  |  |  |
| [`/college-office/non-technical-staff/[id]`](../../src/app/%28dashboard%29/college-office/non-technical-staff/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/college-office/non-technical-staff/import`](../../src/app/%28dashboard%29/college-office/non-technical-staff/import/page.tsx) |  |  |  |  |
| [`/college-office/non-technical-staff/new`](../../src/app/%28dashboard%29/college-office/non-technical-staff/new/page.tsx) |  |  |  |  |
| [`/college-office/non-technical-staff`](../../src/app/%28dashboard%29/college-office/non-technical-staff/page.tsx) |  |  |  |  |
| [`/college-office/office-units`](../../src/app/%28dashboard%29/college-office/office-units/page.tsx) |  |  |  |  |
| [`/college-office/profile/[module]/edit`](../../src/app/%28dashboard%29/college-office/profile/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/college-office/profile/[module]`](../../src/app/%28dashboard%29/college-office/profile/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/college-office/profile`](../../src/app/%28dashboard%29/college-office/profile/page.tsx) |  |  |  |  |
| [`/college-office/settings/faculty-credentials`](../../src/app/%28dashboard%29/college-office/settings/faculty-credentials/page.tsx) |  |  |  |  |
| [`/college-office/staff`](../../src/app/%28dashboard%29/college-office/staff/page.tsx) |  |  |  |  |
| [`/college-staff/profile/[module]/edit`](../../src/app/%28dashboard%29/college-staff/profile/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/college-staff/profile/[module]`](../../src/app/%28dashboard%29/college-staff/profile/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/college-staff/profile/edit`](../../src/app/%28dashboard%29/college-staff/profile/edit/page.tsx) |  |  |  |  |
| [`/college-staff/profile`](../../src/app/%28dashboard%29/college-staff/profile/page.tsx) |  |  |  |  |
| [`/deputy-chief-warden/profile/edit`](../../src/app/%28dashboard%29/deputy-chief-warden/profile/edit/page.tsx) |  |  |  |  |
| [`/deputy-chief-warden/profile`](../../src/app/%28dashboard%29/deputy-chief-warden/profile/page.tsx) |  |  |  |  |
| [`/exam-cell/profile/[module]/edit`](../../src/app/%28dashboard%29/exam-cell/profile/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/exam-cell/profile/[module]`](../../src/app/%28dashboard%29/exam-cell/profile/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/exam-cell/profile`](../../src/app/%28dashboard%29/exam-cell/profile/page.tsx) |  |  |  |  |
| [`/finance/profile/edit`](../../src/app/%28dashboard%29/finance/profile/edit/page.tsx) |  |  |  |  |
| [`/finance/profile`](../../src/app/%28dashboard%29/finance/profile/page.tsx) |  |  |  |  |
| [`/functional-units/members`](../../src/app/%28dashboard%29/functional-units/members/page.tsx) |  |  |  |  |
| [`/functional-units/permissions`](../../src/app/%28dashboard%29/functional-units/permissions/page.tsx) |  |  |  |  |
| [`/functional-units/sub-units`](../../src/app/%28dashboard%29/functional-units/sub-units/page.tsx) |  |  |  |  |
| [`/hod/faculty/[id]/[module]/edit`](../../src/app/%28dashboard%29/hod/faculty/%5Bid%5D/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/hod/faculty/[id]/[module]`](../../src/app/%28dashboard%29/hod/faculty/%5Bid%5D/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/hod/faculty/[id]/credentials`](../../src/app/%28dashboard%29/hod/faculty/%5Bid%5D/credentials/page.tsx) |  |  |  |  |
| [`/hod/faculty/[id]/edit`](../../src/app/%28dashboard%29/hod/faculty/%5Bid%5D/edit/page.tsx) |  |  |  |  |
| [`/hod/faculty/[id]`](../../src/app/%28dashboard%29/hod/faculty/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/hod/faculty/import`](../../src/app/%28dashboard%29/hod/faculty/import/page.tsx) |  |  |  |  |
| [`/hod/faculty/new`](../../src/app/%28dashboard%29/hod/faculty/new/page.tsx) |  |  |  |  |
| [`/hod/faculty`](../../src/app/%28dashboard%29/hod/faculty/page.tsx) |  |  |  |  |
| [`/hod/faculty/profile-completion`](../../src/app/%28dashboard%29/hod/faculty/profile-completion/page.tsx) |  |  |  |  |
| [`/hod/faculty/timeline`](../../src/app/%28dashboard%29/hod/faculty/timeline/page.tsx) |  |  |  |  |
| [`/hod/faculty/transfer`](../../src/app/%28dashboard%29/hod/faculty/transfer/page.tsx) |  |  |  |  |
| [`/hod/functional-units`](../../src/app/%28dashboard%29/hod/functional-units/page.tsx) |  |  |  |  |
| [`/hod/profile/[module]/edit`](../../src/app/%28dashboard%29/hod/profile/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/hod/profile/[module]`](../../src/app/%28dashboard%29/hod/profile/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/hod/profile`](../../src/app/%28dashboard%29/hod/profile/page.tsx) |  |  |  |  |
| [`/hod/settings/department-office`](../../src/app/%28dashboard%29/hod/settings/department-office/page.tsx) |  |  |  |  |
| [`/hod/settings/designations`](../../src/app/%28dashboard%29/hod/settings/designations/page.tsx) |  |  |  |  |
| [`/hod/supporting-staff/[id]/[module]/edit`](../../src/app/%28dashboard%29/hod/supporting-staff/%5Bid%5D/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/hod/supporting-staff/[id]/[module]`](../../src/app/%28dashboard%29/hod/supporting-staff/%5Bid%5D/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/hod/supporting-staff/[id]/credentials`](../../src/app/%28dashboard%29/hod/supporting-staff/%5Bid%5D/credentials/page.tsx) |  |  |  |  |
| [`/hod/supporting-staff/[id]/edit`](../../src/app/%28dashboard%29/hod/supporting-staff/%5Bid%5D/edit/page.tsx) |  |  |  |  |
| [`/hod/supporting-staff/[id]`](../../src/app/%28dashboard%29/hod/supporting-staff/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/hod/supporting-staff/import`](../../src/app/%28dashboard%29/hod/supporting-staff/import/page.tsx) |  |  |  |  |
| [`/hod/supporting-staff/new`](../../src/app/%28dashboard%29/hod/supporting-staff/new/page.tsx) |  |  |  |  |
| [`/hod/supporting-staff`](../../src/app/%28dashboard%29/hod/supporting-staff/page.tsx) |  |  |  |  |
| [`/hostel/profile/[module]/edit`](../../src/app/%28dashboard%29/hostel/profile/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/hostel/profile/[module]`](../../src/app/%28dashboard%29/hostel/profile/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/hostel/profile`](../../src/app/%28dashboard%29/hostel/profile/page.tsx) |  |  |  |  |
| [`/hr-admin/profile/edit`](../../src/app/%28dashboard%29/hr-admin/profile/edit/page.tsx) |  |  |  |  |
| [`/hr-admin/profile`](../../src/app/%28dashboard%29/hr-admin/profile/page.tsx) |  |  |  |  |
| [`/hr/profile/[module]/edit`](../../src/app/%28dashboard%29/hr/profile/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/hr/profile/[module]`](../../src/app/%28dashboard%29/hr/profile/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/hr/profile`](../../src/app/%28dashboard%29/hr/profile/page.tsx) |  |  |  |  |
| [`/iqac-coordinator/profile/[module]/edit`](../../src/app/%28dashboard%29/iqac-coordinator/profile/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/iqac-coordinator/profile/[module]`](../../src/app/%28dashboard%29/iqac-coordinator/profile/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/iqac-coordinator/profile`](../../src/app/%28dashboard%29/iqac-coordinator/profile/page.tsx) |  |  |  |  |
| [`/library/profile/[module]/edit`](../../src/app/%28dashboard%29/library/profile/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/library/profile/[module]`](../../src/app/%28dashboard%29/library/profile/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/library/profile`](../../src/app/%28dashboard%29/library/profile/page.tsx) |  |  |  |  |
| [`/location-dept-head/profile/edit`](../../src/app/%28dashboard%29/location-dept-head/profile/edit/page.tsx) |  |  |  |  |
| [`/location-dept-head/profile`](../../src/app/%28dashboard%29/location-dept-head/profile/page.tsx) |  |  |  |  |
| [`/management/faculty/[collegeId]/departments/[deptId]/faculty/[facultyId]/[module]`](../../src/app/%28dashboard%29/management/faculty/%5BcollegeId%5D/departments/%5BdeptId%5D/faculty/%5BfacultyId%5D/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/management/faculty/[collegeId]/departments/[deptId]/faculty/[facultyId]`](../../src/app/%28dashboard%29/management/faculty/%5BcollegeId%5D/departments/%5BdeptId%5D/faculty/%5BfacultyId%5D/page.tsx) |  |  |  |  |
| [`/management/faculty/[collegeId]`](../../src/app/%28dashboard%29/management/faculty/%5BcollegeId%5D/page.tsx) |  |  |  |  |
| [`/management/faculty/[collegeId]/principal/[module]`](../../src/app/%28dashboard%29/management/faculty/%5BcollegeId%5D/principal/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/management/faculty/[collegeId]/principal`](../../src/app/%28dashboard%29/management/faculty/%5BcollegeId%5D/principal/page.tsx) |  |  |  |  |
| [`/management/faculty/[collegeId]/vice-principal/[module]`](../../src/app/%28dashboard%29/management/faculty/%5BcollegeId%5D/vice-principal/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/management/faculty/[collegeId]/vice-principal`](../../src/app/%28dashboard%29/management/faculty/%5BcollegeId%5D/vice-principal/page.tsx) |  |  |  |  |
| [`/management/faculty`](../../src/app/%28dashboard%29/management/faculty/page.tsx) |  |  |  |  |
| [`/management/profile/edit`](../../src/app/%28dashboard%29/management/profile/edit/page.tsx) |  |  |  |  |
| [`/management/profile`](../../src/app/%28dashboard%29/management/profile/page.tsx) |  |  |  |  |
| [`/panel/profile/[module]/edit`](../../src/app/%28dashboard%29/panel/profile/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/panel/profile/[module]`](../../src/app/%28dashboard%29/panel/profile/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/panel/profile/edit`](../../src/app/%28dashboard%29/panel/profile/edit/page.tsx) |  |  |  |  |
| [`/panel/profile`](../../src/app/%28dashboard%29/panel/profile/page.tsx) |  |  |  |  |
| [`/pd/profile/[module]/edit`](../../src/app/%28dashboard%29/pd/profile/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/pd/profile/[module]`](../../src/app/%28dashboard%29/pd/profile/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/pd/profile`](../../src/app/%28dashboard%29/pd/profile/page.tsx) |  |  |  |  |
| [`/placement-dept/profile/[module]/edit`](../../src/app/%28dashboard%29/placement-dept/profile/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/placement-dept/profile/[module]`](../../src/app/%28dashboard%29/placement-dept/profile/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/placement-dept/profile`](../../src/app/%28dashboard%29/placement-dept/profile/page.tsx) |  |  |  |  |
| [`/principal/faculty/[deptId]/[facultyId]/[module]/edit`](../../src/app/%28dashboard%29/principal/faculty/%5BdeptId%5D/%5BfacultyId%5D/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/principal/faculty/[deptId]/[facultyId]/[module]`](../../src/app/%28dashboard%29/principal/faculty/%5BdeptId%5D/%5BfacultyId%5D/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/principal/faculty/[deptId]/[facultyId]/credentials`](../../src/app/%28dashboard%29/principal/faculty/%5BdeptId%5D/%5BfacultyId%5D/credentials/page.tsx) |  |  |  |  |
| [`/principal/faculty/[deptId]/[facultyId]/edit`](../../src/app/%28dashboard%29/principal/faculty/%5BdeptId%5D/%5BfacultyId%5D/edit/page.tsx) |  |  |  |  |
| [`/principal/faculty/[deptId]/[facultyId]`](../../src/app/%28dashboard%29/principal/faculty/%5BdeptId%5D/%5BfacultyId%5D/page.tsx) |  |  |  |  |
| [`/principal/faculty/[deptId]`](../../src/app/%28dashboard%29/principal/faculty/%5BdeptId%5D/page.tsx) |  |  |  |  |
| [`/principal/faculty/[deptId]/timeline`](../../src/app/%28dashboard%29/principal/faculty/%5BdeptId%5D/timeline/page.tsx) |  |  |  |  |
| [`/principal/faculty/import`](../../src/app/%28dashboard%29/principal/faculty/import/page.tsx) |  |  |  |  |
| [`/principal/faculty/new`](../../src/app/%28dashboard%29/principal/faculty/new/page.tsx) |  |  |  |  |
| [`/principal/faculty/office-only`](../../src/app/%28dashboard%29/principal/faculty/office-only/page.tsx) |  |  |  |  |
| [`/principal/faculty`](../../src/app/%28dashboard%29/principal/faculty/page.tsx) |  |  |  |  |
| [`/principal/faculty/profile-completion`](../../src/app/%28dashboard%29/principal/faculty/profile-completion/page.tsx) |  |  |  |  |
| [`/principal/faculty/staff`](../../src/app/%28dashboard%29/principal/faculty/staff/page.tsx) |  |  |  |  |
| [`/principal/faculty/supporting-staff/[id]/[module]`](../../src/app/%28dashboard%29/principal/faculty/supporting-staff/%5Bid%5D/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/principal/faculty/supporting-staff/[id]`](../../src/app/%28dashboard%29/principal/faculty/supporting-staff/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/principal/faculty/supporting-staff`](../../src/app/%28dashboard%29/principal/faculty/supporting-staff/page.tsx) |  |  |  |  |
| [`/principal/faculty/timeline`](../../src/app/%28dashboard%29/principal/faculty/timeline/page.tsx) |  |  |  |  |
| [`/principal/faculty/transfer`](../../src/app/%28dashboard%29/principal/faculty/transfer/page.tsx) |  |  |  |  |
| [`/principal/functional-units`](../../src/app/%28dashboard%29/principal/functional-units/page.tsx) |  |  |  |  |
| [`/principal/profile/[module]/edit`](../../src/app/%28dashboard%29/principal/profile/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/principal/profile/[module]`](../../src/app/%28dashboard%29/principal/profile/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/principal/profile`](../../src/app/%28dashboard%29/principal/profile/page.tsx) |  |  |  |  |
| [`/principal/special-faculty`](../../src/app/%28dashboard%29/principal/special-faculty/page.tsx) |  |  |  |  |
| [`/principal/staff/[uid]/[module]/edit`](../../src/app/%28dashboard%29/principal/staff/%5Buid%5D/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/principal/staff/[uid]/[module]`](../../src/app/%28dashboard%29/principal/staff/%5Buid%5D/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/principal/staff/[uid]/edit`](../../src/app/%28dashboard%29/principal/staff/%5Buid%5D/edit/page.tsx) |  |  |  |  |
| [`/principal/staff/[uid]`](../../src/app/%28dashboard%29/principal/staff/%5Buid%5D/page.tsx) |  |  |  |  |
| [`/principal/staff/new`](../../src/app/%28dashboard%29/principal/staff/new/page.tsx) |  |  |  |  |
| [`/principal/staff/non-technical/[id]/[module]/edit`](../../src/app/%28dashboard%29/principal/staff/non-technical/%5Bid%5D/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/principal/staff/non-technical/[id]/[module]`](../../src/app/%28dashboard%29/principal/staff/non-technical/%5Bid%5D/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/principal/staff/non-technical/[id]/edit`](../../src/app/%28dashboard%29/principal/staff/non-technical/%5Bid%5D/edit/page.tsx) |  |  |  |  |
| [`/principal/staff/non-technical/[id]`](../../src/app/%28dashboard%29/principal/staff/non-technical/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/principal/staff`](../../src/app/%28dashboard%29/principal/staff/page.tsx) |  |  |  |  |
| [`/purchase/profile/edit`](../../src/app/%28dashboard%29/purchase/profile/edit/page.tsx) |  |  |  |  |
| [`/purchase/profile`](../../src/app/%28dashboard%29/purchase/profile/page.tsx) |  |  |  |  |
| [`/r-and-d/profile/[module]/edit`](../../src/app/%28dashboard%29/r-and-d/profile/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/r-and-d/profile/[module]`](../../src/app/%28dashboard%29/r-and-d/profile/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/r-and-d/profile`](../../src/app/%28dashboard%29/r-and-d/profile/page.tsx) |  |  |  |  |
| [`/rnd-coordinator/profile`](../../src/app/%28dashboard%29/rnd-coordinator/profile/page.tsx) |  |  |  |  |
| [`/scholarship/profile/edit`](../../src/app/%28dashboard%29/scholarship/profile/edit/page.tsx) |  |  |  |  |
| [`/scholarship/profile`](../../src/app/%28dashboard%29/scholarship/profile/page.tsx) |  |  |  |  |
| [`/special-faculty/profile`](../../src/app/%28dashboard%29/special-faculty/profile/page.tsx) |  |  |  |  |
| [`/student/profile`](../../src/app/%28dashboard%29/student/profile/page.tsx) |  |  |  |  |
| [`/super-admin/faculty-profile-completion`](../../src/app/%28dashboard%29/super-admin/faculty-profile-completion/page.tsx) |  |  |  |  |
| [`/t-and-p/profile/[module]/edit`](../../src/app/%28dashboard%29/t-and-p/profile/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/t-and-p/profile/[module]`](../../src/app/%28dashboard%29/t-and-p/profile/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/t-and-p/profile`](../../src/app/%28dashboard%29/t-and-p/profile/page.tsx) |  |  |  |  |
| [`/theatre-admin/profile/[module]/edit`](../../src/app/%28dashboard%29/theatre-admin/profile/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/theatre-admin/profile/[module]`](../../src/app/%28dashboard%29/theatre-admin/profile/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/theatre-admin/profile`](../../src/app/%28dashboard%29/theatre-admin/profile/page.tsx) |  |  |  |  |
| [`/visitor-desk/profile/edit`](../../src/app/%28dashboard%29/visitor-desk/profile/edit/page.tsx) |  |  |  |  |
| [`/visitor-desk/profile`](../../src/app/%28dashboard%29/visitor-desk/profile/page.tsx) |  |  |  |  |
| [`/warden/profile/edit`](../../src/app/%28dashboard%29/warden/profile/edit/page.tsx) |  |  |  |  |
| [`/warden/profile`](../../src/app/%28dashboard%29/warden/profile/page.tsx) |  |  |  |  |
| [`/webmaster/profile/[module]/edit`](../../src/app/%28dashboard%29/webmaster/profile/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/webmaster/profile/[module]`](../../src/app/%28dashboard%29/webmaster/profile/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/webmaster/profile`](../../src/app/%28dashboard%29/webmaster/profile/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/administration/college-people/[uid]` | PATCH DELETE |  |  |  |  |
| `/api/administration/college-people` | POST |  |  |  |  |
| `/api/administration/colleges/[collegeId]/departments/[deptId]/faculty` | GET |  |  |  |  |
| `/api/college/department-office/access` | GET PUT |  |  |  |  |
| `/api/college/department-office` | POST DELETE |  |  |  |  |
| `/api/college/designations/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/designations` | GET POST |  |  |  |  |
| `/api/college/faculty-account-requests/[id]` | PATCH |  |  |  |  |
| `/api/college/faculty-account-requests` | GET POST |  |  |  |  |
| `/api/college/faculty-designations` | GET |  |  |  |  |
| `/api/college/faculty-display-names` | GET |  |  |  |  |
| `/api/college/faculty-lookup` | GET |  |  |  |  |
| `/api/college/faculty-order` | PUT |  |  |  |  |
| `/api/college/faculty-requirement` | GET |  |  |  |  |
| `/api/college/faculty/[id]/college-email/check` | GET |  |  |  |  |
| `/api/college/faculty/[id]/college-email` | PATCH |  |  |  |  |
| `/api/college/faculty/[id]/login` | POST |  |  |  |  |
| `/api/college/faculty/[id]` | GET PATCH DELETE |  |  |  |  |
| `/api/college/faculty/college-email-import` | POST |  |  |  |  |
| `/api/college/faculty/import` | POST |  |  |  |  |
| `/api/college/faculty/link-hod` | POST |  |  |  |  |
| `/api/college/faculty/lookup` | GET |  |  |  |  |
| `/api/college/faculty/me` | GET PATCH |  |  |  |  |
| `/api/college/faculty/modules` | GET POST |  |  |  |  |
| `/api/college/faculty/my-assignments` | GET |  |  |  |  |
| `/api/college/faculty/office-only` | GET POST |  |  |  |  |
| `/api/college/faculty/profile-completion` | GET |  |  |  |  |
| `/api/college/faculty` | GET POST |  |  |  |  |
| `/api/college/faculty/transfer-requests/[id]` | PATCH |  |  |  |  |
| `/api/college/faculty/transfer-requests` | GET POST |  |  |  |  |
| `/api/college/faculty/transfer` | GET POST |  |  |  |  |
| `/api/college/functional-units/[unitId]` | GET POST |  |  |  |  |
| `/api/college/functional-units/people` | GET |  |  |  |  |
| `/api/college/functional-units/permissions/[collegeId]/[id]` | POST |  |  |  |  |
| `/api/college/functional-units/requests/[id]` | POST |  |  |  |  |
| `/api/college/functional-units` | GET |  |  |  |  |
| `/api/college/functional-units/student-work/[workId]` | POST |  |  |  |  |
| `/api/college/functional-units/student-work` | GET POST |  |  |  |  |
| `/api/college/honorifics/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/honorifics` | GET POST |  |  |  |  |
| `/api/college/info` | GET PATCH |  |  |  |  |
| `/api/college/role-seats/[id]` | GET PATCH |  |  |  |  |
| `/api/college/role-seats` | GET POST |  |  |  |  |
| `/api/college/settings/office-units` | GET PUT |  |  |  |  |
| `/api/college/special-faculty/games/assign` | POST DELETE |  |  |  |  |
| `/api/college/special-faculty/games` | GET |  |  |  |  |
| `/api/college/special-faculty/members/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/special-faculty/members/import` | POST |  |  |  |  |
| `/api/college/special-faculty/members` | GET POST |  |  |  |  |
| `/api/college/student/me/profile` | GET PATCH |  |  |  |  |
| `/api/college/supporting-staff-order` | PUT |  |  |  |  |
| `/api/college/supporting-staff/[id]/login` | POST |  |  |  |  |
| `/api/college/supporting-staff/[id]` | GET PATCH DELETE |  |  |  |  |
| `/api/college/supporting-staff/import` | POST |  |  |  |  |
| `/api/college/supporting-staff/me` | GET PATCH |  |  |  |  |
| `/api/college/supporting-staff` | GET POST |  |  |  |  |
| `/api/location/college-browse/faculty` | GET |  |  |  |  |
| `/api/location/functional-units/[unitId]` | GET POST |  |  |  |  |
| `/api/location/functional-units/people` | GET |  |  |  |  |
| `/api/location/functional-units` | GET POST |  |  |  |  |
| `/api/management/colleges/[collegeId]/departments/[deptId]/faculty/[facultyId]` | GET |  |  |  |  |
| `/api/management/colleges/[collegeId]/departments/[deptId]/faculty` | GET |  |  |  |  |
| `/api/management/colleges/[collegeId]/staff` | GET |  |  |  |  |
| `/api/upload/profile-photo` | POST |  |  |  |  |
| `/api/upload/staff-photo` | POST |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `academicSessions` |  |  |  |
| `appointmentLetters` |  |  |  |
| `attendanceRecords` |  |  |  |
| `auditLogs` |  |  |  |
| `budgetRequests` |  |  |  |
| `candidates` |  |  |  |
| `classAdjustments` |  |  |  |
| `colleges` |  |  |  |
| `counters` |  |  |  |
| `courses` |  |  |  |
| `departmentOfficeAccess` |  |  |  |
| `departments` |  |  |  |
| `designations` |  |  |  |
| `employeeIdKeys` |  |  |  |
| `examConfigurations` |  |  |  |
| `examMarksCategories` |  |  |  |
| `facultyAccountCredentials` |  |  |  |
| `facultyAccountRequests` |  |  |  |
| `facultyAssignmentRequests` |  |  |  |
| `facultyMembers` |  |  |  |
| `facultyTransferRequests` |  |  |  |
| `functionalUnitMembers` |  |  |  |
| `functionalUnitOf` |  |  |  |
| `functionalUnits` |  |  |  |
| `hiringBatches` |  |  |  |
| `history` |  |  |  |
| `honorifics` |  |  |  |
| `invigilationDuties` |  |  |  |
| `locationUsers` |  |  |  |
| `locations` |  |  |  |
| `midBankAssignments` |  |  |  |
| `midBankDeadlines` |  |  |  |
| `midQuestionBanks` |  |  |  |
| `notifications` |  |  |  |
| `offerLetters` |  |  |  |
| `permissionRequests` |  |  |  |
| `publications` |  |  |  |
| `roleSeats` |  |  |  |
| `sections` |  |  |  |
| `settings` |  |  |  |
| `specialDepartments` |  |  |  |
| `specialFaculty` |  |  |  |
| `sportsCoachAssignments` |  |  |  |
| `sportsGames` |  |  |  |
| `students` |  |  |  |
| `supportingStaff` |  |  |  |
| `systemUsers` |  |  |  |
| `teachingAssignments` |  |  |  |
| `timetableDrafts` |  |  |  |
| `timetableIncharges` |  |  |  |
| `timetableSlots` |  |  |  |
| `unitMemberRequests` |  |  |  |
| `unitWork` |  |  |  |
| `users` |  |  |  |
| `vacancyRequests` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/app/api/college/faculty-account-requests/credentials.route.test.ts` | 3 | 0 | 0 |
| `src/app/api/college/faculty-order/facultyOrder.route.test.ts` | 5 | 0 | 0 |
| `src/app/api/college/faculty/[id]/facultyDelete.route.test.ts` | 11 | 0 | 0 |
| `src/app/api/college/faculty/[id]/login/route.test.ts` | 4 | 0 | 0 |
| `src/app/api/college/faculty/lookup/lookup.route.test.ts` | 4 | 0 | 0 |
| `src/app/api/college/faculty/office-only/officeOnly.route.test.ts` | 4 | 0 | 0 |
| `src/app/api/college/faculty/principalFields.live.test.ts` | 0 | 0 | 1 |
| `src/app/api/college/faculty/transfer-requests/transferRequests.test.ts` | 3 | 0 | 0 |
| `src/app/api/college/info/route.test.ts` | 4 | 0 | 0 |
| `src/app/api/college/supporting-staff-order/route.test.ts` | 3 | 0 | 0 |
| `src/app/api/college/supporting-staff/staffCreate.route.test.ts` | 36 | 0 | 0 |
| `src/app/api/college/supporting-staff/staffList.route.test.ts` | 2 | 0 | 0 |
| `src/app/api/college/supporting-staff/staffMobileLogin.route.test.ts` | 19 | 0 | 0 |
| `src/components/faculty/EmptyModuleState.test.ts` | 10 | 0 | 0 |
| `src/components/faculty/ProfileFieldsView.header.test.ts` | 6 | 0 | 0 |
| `src/components/faculty/TrainingEntriesView.test.ts` | 4 | 0 | 0 |
| `src/components/faculty/facultyListCells.test.ts` | 21 | 0 | 0 |
| `src/components/faculty/realFacultyTabs.test.ts` | 0 | 0 | 6 |
| `src/components/faculty/tabHeaderNote.test.ts` | 4 | 0 | 0 |
| `src/lib/auth/readOnlyFaculty.guard.emulator.test.ts` | 0 | 0 | 1 |
| `src/lib/auth/readOnlyFaculty.guard.test.ts` | 20 | 0 | 0 |
| `src/lib/faculty/blankEntries.test.ts` | 7 | 0 | 0 |
| `src/lib/faculty/bulkCollegeEmail.emulator.test.ts` | 0 | 0 | 8 |
| `src/lib/faculty/bulkCollegeEmailRows.test.ts` | 5 | 0 | 0 |
| `src/lib/faculty/cascadeDisplayName.test.ts` | 1 | 0 | 0 |
| `src/lib/faculty/changeCollegeEmail.emulator.test.ts` | 0 | 0 | 21 |
| `src/lib/faculty/changeCollegeEmail.test.ts` | 5 | 0 | 0 |
| `src/lib/faculty/degreeHasData.test.ts` | 6 | 0 | 0 |
| `src/lib/faculty/degreeType.test.ts` | 5 | 0 | 0 |
| `src/lib/faculty/displayName.test.ts` | 3 | 0 | 0 |
| `src/lib/faculty/displayNameDirectory.test.ts` | 10 | 0 | 0 |
| `src/lib/faculty/displayNameDirectory.vercel.test.ts` | 4 | 0 | 0 |
| `src/lib/faculty/displayNameSettings.test.ts` | 4 | 0 | 0 |
| `src/lib/faculty/displayNameWriters.test.ts` | 5 | 0 | 0 |
| `src/lib/faculty/domainCatalogue.test.ts` | 28 | 0 | 0 |
| `src/lib/faculty/experienceCalc.formatList.test.ts` | 4 | 0 | 0 |
| `src/lib/faculty/experienceCalc.test.ts` | 10 | 0 | 0 |
| `src/lib/faculty/exportFacultyXlsx.test.ts` | 12 | 0 | 0 |
| `src/lib/faculty/facultyDisplayName.test.ts` | 11 | 0 | 0 |
| `src/lib/faculty/facultyGroup.test.ts` | 5 | 0 | 0 |
| `src/lib/faculty/facultyOrder.test.ts` | 15 | 0 | 0 |
| `src/lib/faculty/facultyTimeline.test.ts` | 15 | 0 | 0 |
| `src/lib/faculty/fieldRenames.test.ts` | 17 | 0 | 0 |
| `src/lib/faculty/groupAudit.test.ts` | 3 | 0 | 0 |
| `src/lib/faculty/highestQualification.test.ts` | 36 | 0 | 0 |
| `src/lib/faculty/importNameColumns.test.ts` | 3 | 0 | 0 |
| `src/lib/faculty/institutionType.emulator.test.ts` | 0 | 0 | 6 |
| `src/lib/faculty/institutionType.test.ts` | 42 | 0 | 0 |
| `src/lib/faculty/latestFirst.test.ts` | 3 | 0 | 0 |
| `src/lib/faculty/legacyKeyDeletes.test.ts` | 4 | 0 | 0 |
| `src/lib/faculty/listOrder.emulator.test.ts` | 0 | 0 | 4 |
| `src/lib/faculty/listOrder.test.ts` | 18 | 0 | 0 |
| `src/lib/faculty/loginLookup.test.ts` | 2 | 0 | 0 |
| `src/lib/faculty/mobileNo.test.ts` | 18 | 0 | 0 |
| `src/lib/faculty/moduleEmpty.test.ts` | 10 | 0 | 0 |
| `src/lib/faculty/monthlyUpload.test.ts` | 14 | 0 | 0 |
| `src/lib/faculty/officeGroup.test.ts` | 2 | 0 | 0 |
| `src/lib/faculty/ownProfile.test.ts` | 19 | 0 | 0 |
| `src/lib/faculty/personalClear.test.ts` | 3 | 0 | 0 |
| `src/lib/faculty/personalRecord.test.ts` | 8 | 0 | 0 |
| `src/lib/faculty/postdocFields.test.ts` | 19 | 0 | 0 |
| `src/lib/faculty/profileCompletionFilters.test.ts` | 8 | 0 | 0 |
| `src/lib/faculty/profileModules.test.ts` | 7 | 0 | 0 |
| `src/lib/faculty/promotionHistory.test.ts` | 23 | 0 | 0 |
| `src/lib/faculty/publicProfileDates.test.ts` | 3 | 0 | 0 |
| `src/lib/faculty/ratification.emulator.test.ts` | 0 | 0 | 6 |
| `src/lib/faculty/ratificationHistory.test.ts` | 35 | 0 | 0 |
| `src/lib/faculty/ratificationRealData.test.ts` | 0 | 0 | 11 |
| `src/lib/faculty/schoolLevelFields.test.ts` | 25 | 0 | 0 |
| `src/lib/faculty/singleSource.emulator.test.ts` | 0 | 0 | 12 |
| `src/lib/faculty/singleSource.test.ts` | 18 | 0 | 0 |
| `src/lib/faculty/singleSourceSwitch.test.ts` | 7 | 0 | 0 |
| `src/lib/faculty/sortDatedThenUndated.test.ts` | 2 | 0 | 0 |
| `src/lib/faculty/syncFacultyPhoto.emulator.test.ts` | 0 | 0 | 9 |
| `src/lib/faculty/syncTrainingEntryCoConductors.test.ts` | 3 | 0 | 0 |
| `src/lib/faculty/trainingSummary.test.ts` | 8 | 0 | 0 |
| `src/lib/faculty/ugPgFields.test.ts` | 16 | 0 | 0 |
| `src/lib/faculty/vacateSeatsOnExit.emulator.test.ts` | 0 | 0 | 12 |
| `src/lib/faculty/yearFields.test.ts` | 23 | 0 | 0 |
| `src/lib/facultyMonthlyReport/individual.test.ts` | 2 | 0 | 0 |
| `src/lib/facultyMonthlyReport/rules.test.ts` | 3 | 0 | 0 |
| `src/lib/facultyMonthlyReport/server.test.ts` | 1 | 0 | 0 |
| `src/lib/firestore/facultyProvisioning.test.ts` | 11 | 0 | 0 |
| `src/lib/firestore/staffHireProvisioning.test.ts` | 3 | 0 | 0 |
| `src/lib/studentProfile/studentProfile.test.ts` | 8 | 0 | 0 |
| `src/lib/supportingStaff/employeeCategory.test.ts` | 16 | 0 | 0 |
| `src/lib/supportingStaff/exportCsv.test.ts` | 12 | 0 | 0 |
| `src/lib/supportingStaff/moduleRecord.test.ts` | 8 | 0 | 0 |
| `src/lib/supportingStaff/personalUpdate.test.ts` | 5 | 0 | 0 |
| `src/lib/supportingStaff/roleCategory.test.ts` | 1 | 0 | 0 |
| `src/lib/supportingStaff/selfProfile.emulator.test.ts` | 0 | 0 | 14 |
| `src/lib/supportingStaff/staffGroup.test.ts` | 5 | 0 | 0 |
| `src/lib/supportingStaff/staffLoginIdentity.test.ts` | 15 | 0 | 0 |

## 7. Checks

- [ ] Every menu page opens, on desktop and phone.
- [ ] Add, edit, delete and approve work.
- [ ] Each role sees only what it should; another college's and another department's data is refused.
- [ ] Resigned or retired faculty cannot change anything.
- [ ] Two people acting on the same record at once does not lose a change.
- [ ] Pressing Submit twice does not create two records.
- [ ] Dates are DD/MM/YYYY and use IST.
- [ ] Exports, imports and PDFs match the screen.
- [ ] Notifications reach the right people.
- [ ] Lists load without reading a whole collection when a filtered query would do.

## 8. Findings

Severity: **High** = wrong data, lost data, or access that should be refused. **Medium** = a task cannot be completed. **Low** = wording or layout.

| # | Severity | Screen / route | What happens | Steps to repeat | Fix / PR | Status |
|---|---|---|---|---|---|---|
| 1 |  |  |  |  |  |  |

## 9. Result

Ready for the pilot: Yes / No

Open items:
