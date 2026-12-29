import type { MetadataRoute } from "next";

// The whole site as ONE app a phone can add to its Home Screen (components/notifications/DeviceSetup.tsx). On iPhone /
// iPad that is the only way to receive push notifications (lib/push/client.ts); on Android and computers it is
// optional. Mark Attendance is a shortcut (long-press the icon on Android) and opens with no internet (public/sw.js);
// the old separate "Attendance" app (public/mark-attendance.webmanifest) keeps working on phones that have it.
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
    shortcuts: [
      {
        name: "Mark Attendance", short_name: "Attendance", url: "/panel/mark-attendance",
        icons: [{ src: "/icons/attendance-192.png", sizes: "192x192", type: "image/png" }],
      },
    ],
  };
}
