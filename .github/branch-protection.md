# Branch Protection Rules for `main`

Use these settings in GitHub for the `main` branch.

## Required protections

- Require a pull request before merging
- Require at least 1 approval
- Dismiss stale approvals when new commits are pushed
- Require conversation resolution before merging
- Restrict direct pushes to `main`

## Required status checks

Require these checks from [.github/workflows/ci.yml](workflows/ci.yml). The names are the job ids exactly as GitHub shows them (the jobs have no `name:` of their own, so they are lowercase):

- `lint`
- `typecheck`
- `test`
- `build`

`audit` is optional: it fails only on critical advisories in production dependencies, and a new advisory can appear overnight without any code change. Add it as a required check only if you want that to block merges.

If a job is ever renamed in `ci.yml`, update the required check here and in GitHub (Settings > Branches or Rules) at the same time; a required check that no longer exists blocks every merge.

## Optional protections

- Require linear history
- Require signed commits
- Restrict force pushes

## Notes

- `npm test` (Vitest) runs in the `test` job and is required. CI runs it with `CI=true`, which makes Vitest fail on obsolete snapshots. Run `CI=true npm test` locally before pushing to see what CI sees.
- The `*.emulator.test.ts` tests are skipped in CI (no Firestore emulator is started), and the Playwright e2e tests are not run in CI.
- If this repository is managed under an organization, a GitHub ruleset can enforce the same policy across multiple branches.
