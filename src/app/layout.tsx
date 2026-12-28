import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "ringback — every missed call texts itself back",
  description:
    "Missed-call text-back for local businesses. When nobody picks up, the caller instantly gets an SMS with your booking link.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <nav className="site-nav">
            <Link href="/">ringback</Link>
            <span className="nav-divider">|</span>
            <Link href="/stats">stats</Link>
          </nav>
        </header>
        <main className="container">{children}</main>
        <footer className="site-footer">
          ringback v0.1 — a small, plain, open-source tool by Shayan Ali.
        </footer>
      </body>
    </html>
  );
}
