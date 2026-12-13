"use client";

import { useState, useEffect } from "react";
import Link from "@/components/v2/PreviewLink";
import { usePathname } from "next/navigation";
import SeoImage from "@/components/v2/SeoImage";
import { logoAlt } from "@/lib/image-seo";
import styles from "./Header.module.css";

export default function Header() {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const pathname = usePathname()?.replace(/^\/v2(?=\/|$)/, "") || "/";

  useEffect(() => {
    setMounted(true);
  }, []);

  const navItems = [
    { href: "/", label: "Home" },
    { href: "/senior-living-design-firm", label: "The Firm" },
    { href: "/services", label: "Services" },
    { href: "/portfolio", label: "Portfolio" },
    { href: "/team", label: "The Team" },
    { href: "/blog", label: "Blog" },
    { href: "/contact", label: "Contact" },
  ];

  useEffect(() => {
    if (!isMobileMenuOpen) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const desktop = window.matchMedia("(min-width: 821px)");
    const close = () => setIsMobileMenuOpen(false);
    desktop.addEventListener("change", close);
    return () => {
      desktop.removeEventListener("change", close);
      document.body.style.overflow = overflow;
    };
  }, [isMobileMenuOpen]);

  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsMobileMenuOpen(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, []);

  useEffect(() => { setIsMobileMenuOpen(false); }, [pathname]);

  const currentPathname = mounted ? pathname : null;

  return (
    <header className={styles.header}>
      <div className={styles.headerContainer}>
        <Link href="/" className={styles.headerLogo}>
          <SeoImage
            src="/images/sbd-logo-transparent.png"
            alt={logoAlt()}
            width={200}
            height={69}
            className={styles.logoImage}
            priority
          />
        </Link>

        <nav className={styles.desktopNav} aria-label="Main navigation">
          {navItems.map((item) => {
            const isActive =
              mounted &&
              (currentPathname === item.href ||
                (item.href !== "/" && currentPathname?.startsWith(item.href)));
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={`${styles.navLink} ${isActive ? styles.active : ""} ${item.href === "/contact" ? styles.contactLink : ""}`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <a className={styles.portalLink} href="https://clients.seniorbydesign.com/portal">Client portal</a>
        <button
          className={styles.mobileMenuButton}
          onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
          aria-label={isMobileMenuOpen ? "Close menu" : "Open menu"}
          aria-expanded={isMobileMenuOpen}
          aria-controls="mobile-navigation"
        >
          <span
            className={`${styles.hamburger} ${isMobileMenuOpen ? styles.hamburgerOpen : ""}`}
          >
            <span></span>
            <span></span>
            <span></span>
          </span>
        </button>
      </div>

      <nav
        id="mobile-navigation"
        aria-label="Mobile navigation"
        className={`${styles.mobileNav} ${isMobileMenuOpen ? styles.mobileNavOpen : ""}`}
      >
        <div className={styles.mobileNavLinks}>
          {navItems.map((item) => {
            const isActive =
              mounted &&
              (currentPathname === item.href ||
                (item.href !== "/" && currentPathname?.startsWith(item.href)));
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={`${styles.mobileNavLink} ${isActive ? styles.active : ""}`}
                onClick={() => setIsMobileMenuOpen(false)}
              >
                {item.label}
              </Link>
            );
          })}
        </div>
        <div className={styles.workspaceLinks}>
          <a href="https://clients.seniorbydesign.com/portal">Client portal</a>
          <Link href="/admin" onClick={() => setIsMobileMenuOpen(false)}>Site admin</Link>
        </div>
      </nav>
    </header>
  );
}
