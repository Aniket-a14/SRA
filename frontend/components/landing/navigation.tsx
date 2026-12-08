"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Menu, X, LayoutDashboard } from "lucide-react";
import { useAuth } from "@/lib/auth-context";

// Root-relative so the nav still works from pages that aren't the landing page
// (a bare "#features" from /changelog resolves to that page and scrolls nowhere).
const navLinks = [
  { name: "Features", href: "/#features" },
  { name: "How it works", href: "/#how-it-works" },
  { name: "Architecture", href: "/#architecture" },
  { name: "CLI", href: "/#developers" },
  { name: "Docs", href: "/docs" },
  { name: "Pricing", href: "/pricing" },
  { name: "Changelog", href: "/changelog" },
];

export function Navigation() {
  const [isScrolled, setIsScrolled] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const menuPanel = useRef<HTMLDivElement>(null);
  const { user } = useAuth();
  // user is null on the first client render (matches the server-rendered,
  // logged-out HTML) and populates after auth-context restores from storage,
  // so switching the CTA here doesn't cause a hydration mismatch.

  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 20);
    };
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  return (
    <header
      onKeyDown={(event) => {
        if (!isMobileMenuOpen) return;
        if (event.key === "Escape") {
          setIsMobileMenuOpen(false);
          menuButton.current?.focus();
        }
        if (event.key === "Tab") {
          const lastLink = Array.from(menuPanel.current?.querySelectorAll<HTMLAnchorElement>("a[href]") ?? []).at(-1);
          if (event.shiftKey && event.target === menuButton.current && lastLink) {
            event.preventDefault();
            lastLink.focus();
          } else if (!event.shiftKey && event.target === lastLink) {
            event.preventDefault();
            menuButton.current?.focus();
          }
        }
      }}
      className={`fixed z-50 transition-all duration-500 ${
        isScrolled
          ? "top-4 left-4 right-4"
          : "top-0 left-0 right-0"
      }`}
    >
      {/* `relative z-50` is what keeps the close button reachable. The mobile menu below is a
          sibling inside this same header with z-40; this bar was position:static, so its
          z-index was auto and the positioned overlay painted straight over it — logo, toggle
          and all. The menu's pt-28 always assumed this bar stayed on top of it. */}
      <nav
        className={`relative z-50 mx-auto transition-all duration-500 ${
          isScrolled || isMobileMenuOpen
            ? "bg-background/80 backdrop-blur-xl border border-foreground/10 rounded-2xl shadow-lg max-w-[1200px]"
            : "bg-transparent max-w-[1400px]"
        }`}
      >
        <div
          className={`flex items-center justify-between transition-all duration-500 px-6 lg:px-8 ${
            isScrolled ? "h-14" : "h-20"
          }`}
        >
          {/* Logo */}
          <Link href="/" className="flex items-center gap-2 group">
            <span className={`font-display tracking-tight transition-all duration-500 ${isScrolled ? "text-xl" : "text-2xl"}`}>SRA</span>
            <span className={`text-muted-foreground font-mono transition-all duration-500 ${isScrolled ? "text-[10px] mt-0.5" : "text-xs mt-1"}`}>MULTI-FORMAT</span>
          </Link>

          {/* Desktop Navigation */}
          <div className="hidden lg:flex items-center gap-10">
            {navLinks.map((link) => (
              <a
                key={link.name}
                href={link.href}
                className="text-sm text-foreground/70 hover:text-foreground transition-colors duration-300 relative group"
              >
                {link.name}
                <span className="absolute -bottom-1 left-0 w-0 h-px bg-foreground transition-all duration-300 group-hover:w-full" />
              </a>
            ))}
          </div>

          {/* Desktop CTA */}
          <div className="hidden lg:flex items-center gap-4">
            {user ? (
              <>
                <span className={`text-foreground/70 transition-all duration-500 ${isScrolled ? "text-xs" : "text-sm"}`}>
                  {user.name?.split(" ")[0] || "Signed in"}
                </span>
                <Button
                  asChild
                  size="sm"
                  className={`bg-foreground hover:bg-foreground/90 text-background rounded-full gap-2 transition-all duration-500 ${isScrolled ? "px-4 h-8 text-xs" : "px-6"}`}
                >
                  <Link href="/projects"><LayoutDashboard className="h-4 w-4" /> Dashboard</Link>
                </Button>
              </>
            ) : (
              <>
                <a href="/auth/login?mode=org" className={`text-foreground/70 hover:text-foreground transition-all duration-500 ${isScrolled ? "text-xs" : "text-sm"}`}>
                  Org Portal
                </a>
                <a href="/auth/login" className={`text-foreground/70 hover:text-foreground transition-all duration-500 ${isScrolled ? "text-xs" : "text-sm"}`}>
                  Sign in
                </a>
                <Button
                  asChild
                  size="sm"
                  className={`bg-foreground hover:bg-foreground/90 text-background rounded-full transition-all duration-500 ${isScrolled ? "px-4 h-8 text-xs" : "px-6"}`}
                >
                  <a href="/auth/signup">Get started</a>
                </Button>
              </>
            )}
          </div>

          {/* Mobile Menu Button */}
          <button
            ref={menuButton}
            type="button"
            onClick={() => setIsMobileMenuOpen((open) => !open)}
            className="lg:hidden p-2"
            aria-label="Toggle menu"
            aria-expanded={isMobileMenuOpen}
            aria-controls="landing-mobile-menu"
          >
            {isMobileMenuOpen ? (
              <X className="w-6 h-6" />
            ) : (
              <Menu className="w-6 h-6" />
            )}
          </button>
        </div>

      </nav>

      {/* Mobile Menu - Full Screen Overlay */}
      <div
        id="landing-mobile-menu"
        ref={menuPanel}
        inert={!isMobileMenuOpen}
        aria-hidden={!isMobileMenuOpen}
        className={`lg:hidden fixed inset-0 overflow-y-auto bg-background z-40 transition-all duration-500 ${
          isMobileMenuOpen
            ? "opacity-100 pointer-events-auto"
            : "opacity-0 pointer-events-none"
        }`}
        style={{ top: 0 }}
      >
        <div className="flex flex-col min-h-full px-8 pt-28 pb-8">
          {/* Navigation Links */}
          <div className="flex-1 flex flex-col justify-center gap-5 pb-8 sm:gap-8">
            {navLinks.map((link, i) => (
              <a
                key={link.name}
                href={link.href}
                onClick={() => setIsMobileMenuOpen(false)}
                className={`text-4xl sm:text-5xl font-display text-foreground hover:text-muted-foreground transition-all duration-500 ${
                  isMobileMenuOpen
                    ? "opacity-100 translate-y-0"
                    : "opacity-0 translate-y-4"
                }`}
                style={{ transitionDelay: isMobileMenuOpen ? `${i * 75}ms` : "0ms" }}
              >
                {link.name}
              </a>
            ))}
          </div>

          {/* Bottom CTAs */}
          <div className={`flex gap-4 pt-8 border-t border-foreground/10 transition-all duration-500 ${
            isMobileMenuOpen
              ? "opacity-100 translate-y-0"
              : "opacity-0 translate-y-4"
          }`}
          style={{ transitionDelay: isMobileMenuOpen ? "300ms" : "0ms" }}
          >
            {user ? (
              <Button
                asChild
                className="flex-1 bg-foreground text-background rounded-full h-14 text-base gap-2"
                onClick={() => setIsMobileMenuOpen(false)}
              >
                <Link href="/projects"><LayoutDashboard className="h-5 w-5" /> Go to dashboard</Link>
              </Button>
            ) : (
              <div className="flex flex-col sm:flex-row gap-3 w-full">
                <Button
                  asChild
                  variant="outline"
                  className="flex-1 rounded-full h-14 text-base"
                  onClick={() => setIsMobileMenuOpen(false)}
                >
                  <a href="/auth/login?mode=org">Org Portal</a>
                </Button>
                <Button
                  asChild
                  variant="outline"
                  className="flex-1 rounded-full h-14 text-base"
                  onClick={() => setIsMobileMenuOpen(false)}
                >
                  <a href="/auth/login">Sign in</a>
                </Button>
                <Button
                  asChild
                  className="flex-1 bg-foreground text-background rounded-full h-14 text-base"
                  onClick={() => setIsMobileMenuOpen(false)}
                >
                  <a href="/auth/signup">Get started</a>
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
