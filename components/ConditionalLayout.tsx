"use client";
import { usePathname } from "next/navigation";
import Header from "./v2/Header";
import Footer from "./v2/Footer";
import ScrollReveal from "./ScrollReveal";
import "./v2/marketing.css";
import "./v2/hotel.css";
export default function ConditionalLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const path = pathname.replace(/^\/v2(?=\/|$)/, "") || "/";
  if (/^\/(admin|portal|account)(\/|$)/.test(path) || path === "/experience" || path.startsWith("/brochure/view")) return <>{children}</>;
  return <div className="sbd-marketing"><a className="sbd-skip-link" href="#main-content">Skip to content</a><ScrollReveal /><Header /><main id="main-content">{children}</main><Footer /></div>;
}
