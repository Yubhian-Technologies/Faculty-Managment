import { test, expect } from "@playwright/test";
import { createAuthenticatedContext } from "../support/auth";
import { readEnv } from "../support/env";

// DESIGN.md section 15: no horizontal page scroll and nothing sticking out of its card at
// 360 / 768 / 1280 px. Add a route to SCREENS when a screen is cleaned up. Needs the seeded
// non-production project (tests/e2e/README.md); skips itself otherwise. Screenshots go to
// test-results for review.
const SCREENS = ["/leave/apply"];
const WIDTHS = [360, 768, 1280];

test.describe("No overflow (DESIGN.md section 15)", () => {
  const env = readEnv(["E2E_FIREBASE_API_KEY", "E2E_UI_EMAIL", "E2E_UI_PASSWORD"] as const);
  test.skip(!env, "Set E2E_FIREBASE_API_KEY, E2E_UI_EMAIL and E2E_UI_PASSWORD (see tests/e2e/README.md).");

  for (const width of WIDTHS) {
    for (const route of SCREENS) {
      test(`${route} at ${width}px`, async ({ browser }) => {
        const api = await createAuthenticatedContext({ email: env!.E2E_UI_EMAIL, password: env!.E2E_UI_PASSWORD });
        const context = await browser.newContext({ viewport: { width, height: 900 }, storageState: await api.storageState() });
        const page = await context.newPage();
        await page.goto(route);
        await page.waitForLoadState("networkidle");

        const result = await page.evaluate(() => {
          const doc = document.documentElement;
          const vw = doc.clientWidth;
          const out: string[] = [];
          // An element is "out" when it sticks past the viewport and no scroll container
          // (a table wrapper) is meant to hold it.
          for (const el of Array.from(document.body.querySelectorAll<HTMLElement>("*"))) {
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) continue;
            if (r.right > vw + 1 || r.left < -1) {
              let p: HTMLElement | null = el.parentElement;
              let held = false;
              while (p && p !== document.body) {
                const ox = getComputedStyle(p).overflowX;
                if (ox === "auto" || ox === "scroll" || ox === "hidden") { held = true; break; }
                p = p.parentElement;
              }
              if (!held) out.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}`);
            }
          }
          return { scrollWidth: doc.scrollWidth, vw, out: out.slice(0, 10) };
        });

        await page.screenshot({ path: `test-results/overflow-${route.replace(/\W+/g, "_")}-${width}.png`, fullPage: true });
        expect(result.scrollWidth, `page scrolls sideways; stray: ${result.out.join(" | ")}`).toBeLessThanOrEqual(result.vw);
        expect(result.out, "elements outside the viewport").toEqual([]);
        await context.close();
        await api.dispose();
      });
    }
  }
});
