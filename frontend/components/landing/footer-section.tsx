"use client";

import Link from "next/link";
import { AnimatedWave } from "./animated-wave";

// Root-relative: the footer renders on /changelog too, where a bare hash would
// resolve against that page instead of the landing sections.
const footerLinks = {
  Product: [
    { name: "Features", href: "/#features" },
    { name: "How it works", href: "/#how-it-works" },
    { name: "Architecture", href: "/#architecture" },
    { name: "Pricing", href: "/pricing" },
    { name: "Org Portal", href: "/auth/login?mode=org" },
    { name: "Changelog", href: "/changelog" },
  ],
  Developers: [
    { name: "Documentation", href: "/docs" },
    { name: "CLI & MCP", href: "/#developers" },
    { name: "Integrations", href: "/#integrations" },
    { name: "Security", href: "/#security" },
  ],
  Legal: [
    { name: "Privacy", href: "/privacy" },
    { name: "Terms", href: "/terms" },
  ],
};

export function FooterSection() {
  return (
    <footer className="relative border-t border-foreground/10">
      {/* Animated wave background */}
      <div className="absolute inset-0 h-64 opacity-20 pointer-events-none overflow-hidden">
        <AnimatedWave />
      </div>

      <div className="relative z-10 max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-12">
        {/* Main Footer */}
        <div className="py-16 lg:py-24">
          <div className="grid grid-cols-2 md:grid-cols-6 gap-12 lg:gap-8">
            {/* Brand Column */}
            <div className="col-span-2">
              <Link href="/" className="inline-flex items-center gap-2 mb-6">
                <span className="text-2xl font-display">SRA</span>
                <span className="text-xs text-muted-foreground font-mono">MULTI-FORMAT</span>
              </Link>

              <p className="text-muted-foreground leading-relaxed mb-8 max-w-xs">
                Smart Requirements Analyzer. Executive-grade IEEE 830, ISO/IEC/IEEE 29148,
                Volere, Agile PRD, and GAMP 5 Validation Suites engineered by a checkpointed
                multi-agent GraphRAG pipeline.
              </p>
            </div>

            {/* Link Columns */}
            {Object.entries(footerLinks).map(([title, links]) => (
              <div key={title}>
                <h3 className="text-sm font-medium mb-6">{title}</h3>
                <ul className="space-y-4">
                  {links.map((link) => (
                    <li key={link.name}>
                      <a
                        href={link.href}
                        className="text-sm text-muted-foreground hover:text-foreground transition-colors inline-flex items-center gap-2"
                      >
                        {link.name}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="py-8 border-t border-foreground/10 flex flex-col md:flex-row items-center justify-between gap-4">
          <p className="text-sm text-muted-foreground">
            &copy; 2026 Smart Requirements Analyzer. All rights reserved.
          </p>
        </div>
      </div>
    </footer>
  );
}
