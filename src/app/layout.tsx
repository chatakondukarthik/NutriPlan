import type { Metadata, Viewport } from "next";
import { Fraunces, Instrument_Sans, Space_Mono } from "next/font/google";
import { AppShell } from "@/components/app-shell";
import { ThemeProvider } from "@/components/theme-provider";
import { ServiceWorkerRegistrar } from "@/components/service-worker-registrar";
import { nodeEnv } from "@/lib/runtime";
import "./globals.css";

const fraunces = Fraunces({
  subsets: ["latin"],
  variable: "--ff-display",
  axes: ["SOFT"],
  display: "swap",
});

const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  variable: "--ff-sans",
  display: "swap",
});

const spaceMono = Space_Mono({
  subsets: ["latin"],
  weight: ["400", "700"],
  variable: "--ff-ledger",
  display: "swap",
});

export const metadata: Metadata = {
  title: "NutriPlan",
  description: "Plan your meals. Know what is in them.",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml", sizes: "any" },
      { url: "/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon-16x16.png", sizes: "16x16", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "NutriPlan",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F5F1E8" },
    { media: "(prefers-color-scheme: dark)", color: "#1C1510" },
  ],
};

/**
 * Apply the saved palette before first paint.
 *
 * There is no server render to read localStorage, so without this a page would
 * flash the default light palette for one frame before React wakes up. It
 * only reads four non-secret preferences and never throws.
 */
const THEME_BOOT = `(function(){try{var g=function(k){return localStorage.getItem(k)};var d=document.documentElement;var m=g('np_theme'),a=g('np_accent'),mo=g('np_motion'),s=g('np_sound');d.dataset.theme=(m==='light'||m==='dark'||m==='system')?m:'system';d.dataset.accent=(a==='forest'||a==='ocean'||a==='plum'||a==='ember')?a:'forest';d.dataset.motion=mo==='off'?'off':'on';d.dataset.sound=s==='off'?'off':'on';}catch(e){}})()`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      data-theme="system"
      data-accent="forest"
      data-motion="on"
      data-sound="on"
      suppressHydrationWarning
      className={`${fraunces.variable} ${instrumentSans.variable} ${spaceMono.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      </head>
      <body className="grain flex h-[100dvh] flex-col overflow-hidden text-ink antialiased">
        <ServiceWorkerRegistrar enabled={nodeEnv("NODE_ENV") === "production"} />
        <ThemeProvider>
          <AppShell>{children}</AppShell>
        </ThemeProvider>
      </body>
    </html>
  );
}
