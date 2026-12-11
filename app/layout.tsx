import type { Metadata } from "next";
import "./globals.css";
import { getSiteUrl, SITE_DESCRIPTION, SITE_NAME } from "@/lib/site";

const TITLE = "Tabletopd — track & rate board games";

export const metadata: Metadata = {
  // Makes every relative URL in the metadata (including the generated og:image) absolute,
  // which link-preview scrapers require.
  metadataBase: getSiteUrl(),
  title: TITLE,
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  // The image itself comes from app/opengraph-image.tsx; Next adds og:image (with width, height
  // and alt) to the page automatically.
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    title: TITLE,
    description: SITE_DESCRIPTION,
    url: "/",
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: SITE_DESCRIPTION,
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-bg font-sans antialiased">{children}</body>
    </html>
  );
}
