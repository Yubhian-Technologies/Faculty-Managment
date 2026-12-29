import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";

// The browser fetches the service worker, the app manifest and its icons itself, with no session, and refuses a
// service worker behind a redirect ("The script resource is behind a redirect") - push could never be turned on.
describe("push / Home Screen files are never sent to /login", () => {
  for (const path of ["/sw.js", "/manifest.webmanifest", "/icons/app-192.png", "/icons/app-512.png"]) {
    it(path, async () => {
      const res = await proxy(new NextRequest(`http://localhost${path}`, { method: "GET" }));
      expect(res.headers.get("location")).toBeNull();
      expect(res.status).not.toBe(307);
    });
  }
});
