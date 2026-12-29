---
paths:
  - src/lib/push/**
  - src/app/api/push/**
  - src/lib/notify.ts
  - src/lib/notifications/**
  - src/hooks/useNotifications.ts
  - src/components/notifications/**
  - public/sw.js
  - src/app/manifest.ts
---

# Push notifications (phone / computer) and the bell

- **One place:** every alert written by `notify()` / `batchNotify()` (`lib/notify.ts`) and `emitWorkflowNotification` (only when newly created) is ALSO pushed to the person's devices by `queuePush` (`lib/push/send.ts`), sent after the response with Next.js `after()`. A feature never sends a push itself; a new alert type is pushed as soon as it goes through `notify()`. Direct writes to `colleges/{c}/notifications` that skip `notify()` (hiring, vacancies, some admin routes - about 12 files) stay in-app only until moved onto it.
- **Sending:** Firebase Cloud Messaging, data-only messages (`title`, `body`, `link`, `type`, `tag`, `urgent`); `public/sw.js` shows them (`push`), opens `link` on a tap (reuses an open tab) and posts `fms-push` to open tabs so the bell refreshes. Dead tokens (`registration-token-not-registered`, `invalid-registration-token`, `invalid-argument`) are removed. Every error is swallowed - a push never fails a request. Off under Vitest (unless a test passes its own `messenger`) and with `PUSH_DISABLED=1`.
- **Devices:** `pushDevices/{uid}` (top level - the same phone whatever college the alert is for): `devices.{id}` {token, platform, addedAt, lastSeenAt} (id = first 12 bytes of SHA-256 of the token, at most 10, the least recently seen dropped) + `prefs`. `pushTokens/{id}` = the token's owner: when another person turns notifications on in the same browser, it leaves the previous person's list. Written only by `GET/POST/PUT/DELETE /api/push/devices` (any signed-in role through `requireRole`, so read-only faculty cannot register). Read once per recipient per alert (cached 60 s per instance, `forgetPushDevices`). Signing out removes this browser (`forgetPushOnSignOut` in `useAuth`).
- **Settings** (`lib/push/groups.ts`, pure): on / off, groups My Classes / Waiting for Me / My Requests / Reminders / Everything Else (`pushGroupOf` from the notification type), quiet hours IST (default 21:00 - 07:00, may cross midnight). `URGENT_TYPES` (a class about to start without its teacher, or one the person must take) come even in quiet hours, with high urgency. The bell always shows everything.
- **Browser:** `lib/push/client.ts` - `pushState` (unsupported / needs-install (iPhone outside the Home Screen app) / not-configured (no `NEXT_PUBLIC_FIREBASE_VAPID_KEY`) / denied / off / on), `turnOnPush` (from a tap; asks permission, `getToken` with the app's own service worker registration), `turnOffPush`, `refreshPush` (on each load: token changed or a day old -> sent again). UI: the bell's Settings (`PushSettingsPanel`: this device, groups, quiet hours, My Devices with Remove), a "Get Alerts on This Device" card in the bell, and `PushPrompt` (corner card 4 s after load, "Not Now" = 14 days).
- **Never behind the login:** `/sw.js`, `/manifest.webmanifest` and `/icons` are in `PUBLIC_PATHS` (`src/proxy.ts`): a service worker behind a redirect is refused, so push could not be turned on (`proxy.pushFiles.test.ts`).
- **iPhone / iPad:** web push only from the Home Screen app (iOS 16.4+): `src/app/manifest.ts` (whole site, `start_url` "/", icons `public/icons/app-192|512.png`) + `appleWebApp` in the root layout. Mark Attendance keeps its own manifest.
- **The bell** (`lib/notifications/liveFeed.ts`, `hooks/useNotifications.ts`): the live list listener stays off (paused Oct 2026 for read cost). The count is `GET /api/college/notifications?count=1` (a count query on toUid + read == false, 1 read) on load, when the tab comes back (at most every 30 s), on a push, and every 5 minutes while in view; the list (30) is fetched only while the drawer is open (and again on a push). Tapping an alert opens its `link`.
- **Setup (once):** Firebase console > Project Settings > Cloud Messaging > Web Push certificates > Generate key pair; put the public key in Vercel as `NEXT_PUBLIC_FIREBASE_VAPID_KEY` (all environments) and redeploy. The Firebase Cloud Messaging API (V1) must be enabled in Google Cloud for the project; the admin service account sends.
- **Timed alerts** (class starting soon, adjustment not accepted, leave waiting that starts tomorrow, check-out reminder) come from the 15-minute job: `.claude/rules/timed-alerts.md`.
- Tests `lib/push/push.test.ts`, `lib/notifications/liveFeed.test.ts`.
