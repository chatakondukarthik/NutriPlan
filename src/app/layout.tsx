import type { Metadata, Viewport } from "next";
import { Fraunces, Instrument_Sans, Space_Mono } from "next/font/google";
import { AppShell } from "@/components/app-shell";
import { FontProvider } from "@/components/font-provider";
import { ThemeProvider } from "@/components/theme-provider";
import { ServiceWorkerRegistrar } from "@/components/service-worker-registrar";
import { APPEARANCE_BOOT } from "@/lib/appearance-boot";
import { nodeEnv } from "@/lib/runtime";
import "./globals.css";

const fraunces = Fraunces({
  subsets: ["latin"],
  variable: "--ff-default-display",
  axes: ["SOFT"],
  display: "swap",
});

const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  variable: "--ff-default-sans",
  display: "swap",
});

const spaceMono = Space_Mono({
  subsets: ["latin"],
  weight: ["400", "700"],
  variable: "--ff-default-ledger",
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
        <script dangerouslySetInnerHTML={{ __html: APPEARANCE_BOOT }} />
      </head>
      <body className="grain flex h-[100dvh] flex-col overflow-hidden text-ink antialiased">
        <ServiceWorkerRegistrar enabled={nodeEnv("NODE_ENV") === "production"} />
        <ThemeProvider>
          <FontProvider>
            <AppShell>{children}</AppShell>
          </FontProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
