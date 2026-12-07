import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { Source_Sans_3, Figtree } from "next/font/google";
import { AppearanceProvider } from "@/components/providers/AppearanceProvider";
import { ThemeProvider } from "@/components/providers/ThemeProvider";
import { ChibakoToaster } from "@/components/providers/ChibakoToaster";
import { AppInstallProvider } from "@/features/pwa/components/AppInstallProvider";
import { APPEARANCE_INIT_SCRIPT } from "@/lib/appearance";
import { cn } from "@/lib/utils";
import "./globals.css";

const dmSans = localFont({
  src: "../../public/fonts/DMSans.woff2",
  weight: "100 1000",
  variable: "--font-dm-sans",
  display: "swap",
  preload: true,
});
const encodeSans = localFont({
  src: "../../public/fonts/EncodeSans.woff2",
  weight: "100 900",
  variable: "--font-encode-sans",
  declarations: [{ prop: "font-stretch", value: "75% 125%" }],
  display: "swap",
  preload: false,
});
const questrial = localFont({
  src: "../../public/fonts/Questrial.woff2",
  weight: "400",
  variable: "--font-questrial",
  display: "swap",
  preload: false,
});
const quicksand = localFont({
  src: "../../public/fonts/Quicksand.woff2",
  weight: "300 700",
  variable: "--font-quicksand",
  display: "swap",
  preload: false,
});
const figtreeHeading = Figtree({ subsets: ["latin"], variable: "--font-figtree", preload: false });
const sourceSans3 = Source_Sans_3({ subsets: ["latin"], variable: "--font-source-sans", preload: false });

function AppearanceInitScript() {
  return (
    <script
      id="chibako-appearance"
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: APPEARANCE_INIT_SCRIPT }}
    />
  );
}

export const metadata: Metadata = {
  title: { default: "Chibako", template: "%s · Chibako" },
  description: "Self-hosted second brain with AI agent access.",
  icons: {
    icon: [
      { url: "/favicon_io/favicon.ico" },
      { url: "/favicon_io/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon_io/favicon-16x16.png", sizes: "16x16", type: "image/png" },
    ],
    apple: "/favicon_io/apple-touch-icon.png",
  },
  manifest: "/site.webmanifest",
  appleWebApp: { capable: true, title: "Chibako", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f1f2ee" },
    { media: "(prefers-color-scheme: dark)", color: "#19191a" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={cn(
        "font-sans",
        dmSans.variable,
        encodeSans.variable,
        questrial.variable,
        quicksand.variable,
        sourceSans3.variable,
        figtreeHeading.variable
      )}
    >
      <head><AppearanceInitScript /></head>
      <body>
        <ThemeProvider>
          <AppearanceProvider>
            <AppInstallProvider>{children}</AppInstallProvider>
            <ChibakoToaster />
          </AppearanceProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
