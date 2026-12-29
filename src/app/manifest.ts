import type { MetadataRoute } from "next";

// The whole site as an app a phone can add to its Home Screen. On iPhone / iPad that is the only way to receive
// push notifications (lib/push/client.ts); on Android and computers it is optional. Mark Attendance keeps its own
// manifest (panel/mark-attendance/layout.tsx), which opens straight on that page.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Vishnu People",
    short_name: "Vishnu People",
    description: "Integrated college management platform for Vishnu institutions.",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#1d4ed8",
    icons: [
      { src: "/icons/app-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/app-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
}
