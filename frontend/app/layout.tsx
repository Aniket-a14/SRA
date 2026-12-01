import React from "react"
import type { Metadata, Viewport } from 'next'
import { Instrument_Sans, Instrument_Serif, JetBrains_Mono } from 'next/font/google'
import { Analytics } from '@vercel/analytics/next'
import { SpeedInsights } from '@vercel/speed-insights/next'
import { Providers } from "@/components/providers"
import { Toaster } from "@/components/ui/sonner"
import './globals.css'
import {
  DEFAULT_DESCRIPTION,
  DEFAULT_ROBOTS,
  DEFAULT_TITLE,
  SEO_KEYWORDS,
  SHORT_SITE_NAME,
  SITE_NAME,
  SITE_URL,
} from "@/lib/seo"

const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  variable: '--font-instrument'
});

const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  variable: '--font-instrument-serif'
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: '--font-jetbrains'
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fafafa" },
    { media: "(prefers-color-scheme: dark)", color: "#09090b" },
  ],
}

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  applicationName: SHORT_SITE_NAME,
  title: {
    default: DEFAULT_TITLE,
    template: "%s | SRA",
  },
  description: DEFAULT_DESCRIPTION,
  keywords: SEO_KEYWORDS,
  authors: [{ name: SHORT_SITE_NAME, url: SITE_URL }],
  creator: SHORT_SITE_NAME,
  publisher: SHORT_SITE_NAME,
  category: "Developer Tools",
  referrer: "origin-when-cross-origin",
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
  robots: DEFAULT_ROBOTS,
  openGraph: {
    type: "website",
    locale: "en_US",
    url: SITE_URL,
    siteName: SITE_NAME,
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
  },
  // No `icons` key: app/favicon.ico, app/icon.tsx, and app/apple-icon.tsx are
  // picked up automatically by the Next.js App Router file conventions.
}

function resolveBackendOrigin(): string | null {
  const raw = (process.env.NEXT_PUBLIC_BACKEND_URL || "").trim();
  if (!raw) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const backendOrigin = resolveBackendOrigin();
  return (
    <html lang="en" className="scroll-smooth" suppressHydrationWarning>
      {backendOrigin && (
        <head>
          <link rel="preconnect" href={backendOrigin} crossOrigin="anonymous" />
          <link rel="dns-prefetch" href={backendOrigin} />
        </head>
      )}
      {/* suppressHydrationWarning: browser extensions (Grammarly, etc.) inject
          attributes like data-gr-ext-installed onto <body> after SSR, which React
          otherwise flags as a hydration mismatch. Scoped to this one element — it
          only silences attribute diffs on <body> itself, not on the app tree. */}
      <body suppressHydrationWarning className={`${instrumentSans.variable} ${instrumentSerif.variable} ${jetbrainsMono.variable} font-sans antialiased`}>
        <Providers>
          {children}
          <Toaster closeButton />
        </Providers>
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  )
}
