"use client";

import { useEffect, useState, useRef } from "react";
import { Shield, Lock, Eye, FileCheck } from "lucide-react";

const securityFeatures = [
  {
    icon: Lock,
    title: "AES-256-GCM BYOK & TEI vault",
    description: "Credentials for Gemini, OpenAI, Claude, Grok, OpenRouter, and private TEI endpoints are encrypted at rest with AES-256-GCM and never leave the server in plaintext.",
  },
  {
    icon: Shield,
    title: "6-Role Organization RBAC",
    description: "Enforce Owner, Admin, Standards Architect, Approver, Member, and Auditor permissions across Teams, Validation Suites, custom templates, and locked baselines.",
  },
  {
    icon: Eye,
    title: "Zero-3rd-Party RAG residency",
    description: "Run Cloudflare BGE + OpenAI hybrid indexing by default with zero platform Gemini dependency, or lock Organizations strictly to private or ops-managed TEI endpoints.",
  },
  {
    icon: FileCheck,
    title: "Immutable audits & GDPR",
    description: "Tamper-evident organization audit logs, SHA-256 token rotation, CSP + CSRF guards, and built-in GDPR Art. 15, 17, and 20 full account export and permanent erasure.",
  },
];

const certifications = ["AES-256-GCM", "6-Role Org RBAC", "Zero-3rd-Party TEI", "Baseline Locks", "Org Audit Trail", "GDPR Export"];

export function SecuritySection() {
  const [isVisible, setIsVisible] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setIsVisible(true);
      },
      { threshold: 0.1 }
    );

    if (sectionRef.current) observer.observe(sectionRef.current);
    return () => observer.disconnect();
  }, []);

  return (
    <section id="security" ref={sectionRef} className="relative py-16 sm:py-20 lg:py-32 bg-foreground/[0.02] overflow-hidden">
      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-12">
        <div className="grid lg:grid-cols-2 gap-16 lg:gap-24">
          {/* Left: Content */}
          <div
            className={`transition-all duration-700 ${
              isVisible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-8"
            }`}
          >
            <span className="inline-flex items-center gap-3 text-sm font-mono text-muted-foreground mb-6">
              <span className="w-8 h-px bg-foreground/30" />
              Security
            </span>
            <h2 className="text-4xl lg:text-6xl font-display tracking-tight mb-8">
              Your keys.
              <br />
              Your data.
            </h2>
            <p className="text-xl text-muted-foreground leading-relaxed mb-12">
              Bring your own API key and keep full ownership of your architecture. Encryption,
              refresh-token rotation, team isolation, and distributed rate limiting are built
              into every layer of the platform.
            </p>

            {/* Certifications */}
            <div className="flex flex-wrap gap-3">
              {certifications.map((cert, index) => (
                <span
                  key={cert}
                  className={`px-4 py-2 border border-foreground/10 text-sm font-mono transition-all duration-500 ${
                    isVisible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-4"
                  }`}
                  style={{ transitionDelay: `${index * 50 + 200}ms` }}
                >
                  {cert}
                </span>
              ))}
            </div>
          </div>

          {/* Right: Features */}
          <div className="grid gap-6">
            {securityFeatures.map((feature, index) => (
              <div
                key={feature.title}
                className={`p-6 border border-foreground/10 hover:border-foreground/20 transition-all duration-500 group ${
                  isVisible ? "opacity-100 translate-x-0" : "opacity-0 translate-x-8"
                }`}
                style={{ transitionDelay: `${index * 100}ms` }}
              >
                <div className="flex items-start gap-4">
                  <div className="shrink-0 w-10 h-10 flex items-center justify-center border border-foreground/10 group-hover:bg-foreground group-hover:text-background transition-colors duration-300">
                    <feature.icon className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-lg font-medium mb-1 group-hover:translate-x-1 transition-transform duration-300">
                      {feature.title}
                    </h3>
                    <p className="text-muted-foreground">{feature.description}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
