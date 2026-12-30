import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { brand } from "@/config";
import { Pwa } from "@/components/pwa";
import { themeBoot } from "@/components/theme";
import splash from "@/generated/splash.json";
import "./globals.css";

export const metadata: Metadata = {
  title: brand.name, description: brand.description, applicationName: brand.name, manifest: "/manifest.webmanifest", robots: { index: false, follow: false }, formatDetection: { telephone: false, date: false, address: false },
  icons: { icon: [{ url: "/icons/icon.svg", type: "image/svg+xml" }, { url: "/icons/icon-192.png", sizes: "192x192" }], apple: "/icons/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: brand.name, statusBarStyle: "default", startupImage: splash.map((s) => ({ url: s.url, media: s.media })) },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", interactiveWidget: "resizes-content", themeColor: "#f5f5f3" };

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const nonce = (await headers()).get("x-nonce") ?? undefined; // reading it also keeps pages out of any shared cache
  return <html lang="en" suppressHydrationWarning><body><script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: themeBoot }} />{children}<Pwa /></body></html>;
}
