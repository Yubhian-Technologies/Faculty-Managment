import type { Metadata, Viewport } from "next";
import { Public_Sans } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { Analytics } from "@vercel/analytics/next";

// preload: false - the page already renders in Public Sans once it is used; preloading it
// made Chrome warn "preloaded but not used" on pages that paint text late (login
// redirects, dashboards behind auth) without any visible benefit.
const publicSans = Public_Sans({ subsets: ["latin"], variable: "--font-public-sans", preload: false });

export const metadata: Metadata = {
  title: "Vishnu People",
  description: "Integrated college management platform for Vishnu institutions.",
  icons: { icon: "/favicon.ico", apple: "/icons/app-192.png" },
  // The site can be added to a phone's Home Screen (src/app/manifest.ts) - on iPhone that is the only way to get
  // push notifications (lib/push/client.ts).
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Vishnu People", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#1d4ed8",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      {/* suppressHydrationWarning: browser extensions (e.g. custom cursors) add attributes to <body> before React hydrates. */}
      <body className={`${publicSans.variable} font-sans antialiased`} suppressHydrationWarning>
        <Providers>{children}</Providers>
        <SpeedInsights />
        <Analytics />
      </body>
    </html>
  );
}
