import type { Metadata, Viewport } from "next";
import { CartProvider } from "@/components/cart-provider";
import { AppQueryProvider } from "@/components/query-provider";
import "./globals.css";

export const metadata: Metadata = {
  title: "The Social's | Food Court",
  description: "One cart for your favourite food court kitchens.",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/pwa-icon/192", apple: "/pwa-icon/192" },
  appleWebApp: { capable: true, statusBarStyle: "default", title: "The Social's" },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#FFF7ED" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body><a className="skip" href="#main">Skip to content</a><CartProvider><AppQueryProvider>{children}</AppQueryProvider></CartProvider></body></html>;
}
