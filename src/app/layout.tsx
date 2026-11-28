import type { Metadata, Viewport } from "next";
import "@fontsource/league-gothic/400.css";
import "@fontsource-variable/libre-franklin/wght.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Top Shelf",
  description: "Private multi-AI hub",
};

export const viewport: Viewport = { themeColor: "#2b190e", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-dvh flex flex-col">{children}</body>
    </html>
  );
}
