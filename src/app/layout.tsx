import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Shrink a video — compress video in your browser",
  description:
    "Make a video small enough to send. Everything happens on your device — nothing is uploaded, no account, no watermark.",
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
