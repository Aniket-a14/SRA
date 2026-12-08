"use client";

import { useEffect, useRef, useState } from "react";

const steps = [
  {
    number: "I",
    title: "Capture, import, or compile templates",
    description: "Start from stakeholder notes, import existing PDF/Word specs into versioned diffs, or compile custom DOCX/PDF templates across 11 built-in standards.",
    code: `POST /api/v1/analyze
Authorization: Bearer <access_token>
Content-Type: application/json

{
  "format": "iso29148",
  "text": "Warehouse staff scan incoming stock and flag low quantities."
}`,
  },
  {
    number: "II",
    title: "Multi-agent generation & suites",
    description: "Product Owner, Hybrid GraphRAG, Architect, and Developer agents draft specs or V-Model / GAMP 5 Validation Suites while tracing suspect links across versions.",
    code: `[ProductOwner]   refining scope & baseline rules...
[HybridGraphRAG] retrieving Cloudflare BGE + graph context...
[Architect]      designing entities & NFR traceability...
[Developer]      drafting ISO 29148 / URS->FRS sections...
[MermaidRepair]  verified 4 diagrams (Mermaid 12.4)
[Critic]         rubric score 91 / 100 — baseline ready`,
  },
  {
    number: "III",
    title: "Sync via CLI, MCP & GitHub Issues",
    description: "Co-edit live via Yjs CRDT, export Tectonic LaTeX PDFs, sync GitHub Issues, connect coding agents over MCP, and run impact checks from the terminal.",
    code: `$ sra init
$ sra sync
$ sra mcp-setup
$ sra issues sync
$ sra check && sra push

# 14 / 16 requirements verified against repo files`,
  },
];

export function HowItWorksSection() {
  const [activeStep, setActiveStep] = useState(0);
  const [isVisible, setIsVisible] = useState(false);
  const sectionRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    const interval = setInterval(() => {
      setActiveStep((prev) => (prev + 1) % steps.length);
    }, 5000);
    return () => clearInterval(interval);
  }, []);

  return (
    <section
      id="how-it-works"
      ref={sectionRef}
      className="relative py-16 sm:py-20 lg:py-32 bg-foreground text-background overflow-hidden"
    >
      {/* Diagonal lines pattern */}
      <div className="absolute inset-0 opacity-[0.03] pointer-events-none">
        <div className="absolute inset-0" style={{
          backgroundImage: `repeating-linear-gradient(
            -45deg,
            transparent,
            transparent 40px,
            currentColor 40px,
            currentColor 41px
          )`
        }} />
      </div>

      <div className="relative z-10 max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-12">
        {/* Header */}
        <div className="mb-16 lg:mb-24">
          <span className="inline-flex items-center gap-3 text-sm font-mono text-background/50 mb-6">
            <span className="w-8 h-px bg-background/30" />
            Process
          </span>
          <h2
            className={`text-4xl lg:text-6xl font-display tracking-tight transition-all duration-700 ${
              isVisible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-4"
            }`}
          >
            Three steps.
            <br />
            <span className="text-background/50">One verified spec.</span>
          </h2>
        </div>

        {/* Main content */}
        <div className="grid lg:grid-cols-2 gap-12 lg:gap-24 min-w-0">
          {/* Steps */}
          <div className="space-y-0 min-w-0">
            {steps.map((step, index) => (
              <button
                key={step.number}
                type="button"
                onClick={() => setActiveStep(index)}
                className={`w-full text-left py-8 border-b border-background/10 transition-all duration-500 group ${
                  activeStep === index ? "opacity-100" : "opacity-40 hover:opacity-70"
                }`}
              >
                <div className="flex items-start gap-4 sm:gap-6 min-w-0">
                  <span className="font-display text-3xl text-background/30 shrink-0">{step.number}</span>
                  <div className="flex-1 min-w-0">
                    <h3 className="text-2xl lg:text-3xl font-display mb-3 group-hover:translate-x-2 transition-transform duration-300">
                      {step.title}
                    </h3>
                    <p className="text-background/60 leading-relaxed">
                      {step.description}
                    </p>

                    {/* Progress indicator */}
                    {activeStep === index && (
                      <div className="mt-4 h-px bg-background/20 overflow-hidden">
                        <div
                          className="h-full bg-background w-0"
                          style={{
                            animation: 'progress 5s linear forwards'
                          }}
                        />
                      </div>
                    )}
                  </div>
                </div>
              </button>
            ))}
          </div>

          {/* Code display */}
          <div className="lg:sticky lg:top-32 self-start min-w-0 w-full">
            <div className="border border-background/10 overflow-hidden w-full">
              {/* Window header */}
              <div className="px-4 sm:px-6 py-4 border-b border-background/10 flex items-center justify-between gap-4">
                <div className="flex gap-2 shrink-0">
                  <div className="w-3 h-3 rounded-full bg-background/20" />
                  <div className="w-3 h-3 rounded-full bg-background/20" />
                  <div className="w-3 h-3 rounded-full bg-background/20" />
                </div>
                <span className="text-xs font-mono text-background/40 truncate">
                  {activeStep === 0 ? "request.json" : activeStep === 1 ? "pipeline.log" : "terminal"}
                </span>
              </div>

              {/* Code content */}
              <div className="p-4 sm:p-6 lg:p-8 font-mono text-xs sm:text-sm min-h-[280px] overflow-x-auto">
                <pre className="text-background/70 w-max min-w-full">
                  {steps[activeStep].code.split('\n').map((line, lineIndex) => (
                    <div
                      key={`${activeStep}-${lineIndex}`}
                      className="leading-loose code-line-reveal whitespace-pre"
                      style={{
                        animationDelay: `${lineIndex * 80}ms`,
                      }}
                    >
                      <span className="text-background/20 select-none w-8 inline-block">{lineIndex + 1}</span>
                      <span className="inline-flex">
                        {line.split('').map((char, charIndex) => (
                          <span
                            key={`${activeStep}-${lineIndex}-${charIndex}`}
                            className="code-char-reveal"
                            style={{
                              animationDelay: `${lineIndex * 80 + charIndex * 15}ms`,
                            }}
                          >
                            {char === ' ' ? '\u00A0' : char}
                          </span>
                        ))}
                      </span>
                    </div>
                  ))}
                </pre>
              </div>

              {/* Status */}
              <div className="px-6 py-4 border-t border-background/10 flex items-center gap-3">
                <span className="w-2 h-2 rounded-full bg-green-400 animate-pulse" />
                <span className="text-xs font-mono text-background/40">Ready</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <style jsx>{`
        @keyframes progress {
          from { width: 0%; }
          to { width: 100%; }
        }

        .code-line-reveal {
          opacity: 0;
          transform: translateX(-8px);
          animation: lineReveal 0.4s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }

        @keyframes lineReveal {
          to {
            opacity: 1;
            transform: translateX(0);
          }
        }

        .code-char-reveal {
          opacity: 0;
          filter: blur(8px);
          animation: charReveal 0.3s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }

        @keyframes charReveal {
          to {
            opacity: 1;
            filter: blur(0);
          }
        }
      `}</style>
    </section>
  );
}
