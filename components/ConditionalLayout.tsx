"use client";
import Script from "next/script";
import { usePathname } from "next/navigation";
import Header from "./v2/Header";
import Footer from "./v2/Footer";
import ScrollReveal from "./ScrollReveal";
import "./v2/marketing.css";
import "./v2/hotel.css";
export default function ConditionalLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const path = pathname.replace(/^\/v2(?=\/|$)/, "") || "/";
  if (/^\/(admin|portal|account)(\/|$)/.test(path) || path.startsWith("/brochure/view")) return <>{children}</>;
  const key = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY;
  const captcha = key && <Script src={`https://www.google.com/recaptcha/api.js?render=${key}`} strategy="afterInteractive" />;
  if (path === "/experience") return <>{captcha}{children}</>;
  return <div className="sbd-marketing">{captcha}<a className="sbd-skip-link" href="#main-content">Skip to content</a><ScrollReveal /><Header /><main id="main-content">{children}</main><Footer /></div>;
}
