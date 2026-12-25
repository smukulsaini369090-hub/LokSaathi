import type { Metadata, Viewport } from "next";
import "./globals.css";
import { LanguageProvider } from "@/components/LanguageContext";
import { Header, BottomNav } from "@/components/Navigation";
import { Footer } from "@/components/Footer";
import { PWAInstallBanner } from "@/components/PWAInstallBanner";
import { OnboardingGuide } from "@/components/OnboardingGuide";
import { AppUpdateNotifier } from "@/components/AppUpdateNotifier";
import { TOTAL_SCHEMES, formatStatesList } from "@/lib/catalog-meta";
import { getSiteUrl } from "@/lib/site-url";

const SITE_URL = getSiteUrl();

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "LokSaathi — सरकारी योजना एवं दस्तावेज़ सहायक",
    template: "%s",
  },
  description:
    "अपनी स्थानीय भाषा में बोलकर जानिए सरकारी योजनाओं की पात्रता, असली शुल्क व दस्तावेज़ों का सरल अर्थ।",
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icons/icon-192.png", type: "image/png", sizes: "192x192" },
    ],
    shortcut: "/favicon.ico",
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "LokSaathi",
  },
  openGraph: {
    type: "website",
    locale: "hi_IN",
    alternateLocale: ["en_IN"],
    url: SITE_URL,
    siteName: "LokSaathi (लोकसाथी)",
    title: "LokSaathi — अपनी भाषा में जानें सरकारी योजनाएं और पात्रता",
    description:
      `${formatStatesList("hi")} की ${TOTAL_SCHEMES} सत्यापित सरकारी योजनाओं की जांच, दलाल-मुक्त शुल्क जानकारी और दस्तावेज़ सहायता — 100% निःशुल्क।`,
    images: [
      {
        url: "/icons/icon-512.png",
        width: 512,
        height: 512,
        alt: "LokSaathi Logo",
      },
    ],
  },
  twitter: {
    card: "summary",
    title: "LokSaathi — सरकारी योजना एवं दस्तावेज़ सहायक",
    description: "बोलकर जानें सरकारी योजना पात्रता और दस्तावेज़ों का सरल अर्थ।",
  },
};

export const viewport: Viewport = {
  themeColor: "#1a56db",
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="hi" suppressHydrationWarning>
      <body className="min-h-screen bg-slate-50 text-gray-900 font-sans antialiased pb-20 md:pb-8 selection:bg-blue-100 selection:text-blue-900">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:px-4 focus:py-2.5 focus:rounded-xl focus:bg-blue-700 focus:text-white focus:text-sm focus:font-bold focus:shadow-lg"
        >
          मुख्य सामग्री पर जाएं / Skip to main content
        </a>
        <LanguageProvider>
          <Header />
          <main id="main-content" tabIndex={-1} className="max-w-2xl mx-auto min-h-[calc(100vh-3.5rem)] focus:outline-none">
            {children}
          </main>
          <Footer />
          <PWAInstallBanner />
          <OnboardingGuide />
          <AppUpdateNotifier />
          <BottomNav />
        </LanguageProvider>
      </body>
    </html>
  );
}
