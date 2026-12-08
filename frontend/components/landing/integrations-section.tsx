"use client";

import { useEffect, useState, useRef } from "react";

const integrations = [
  { name: "Gemini", category: "BYOK LLM Provider" },
  { name: "OpenAI", category: "LLM & Embeddings" },
  { name: "Claude", category: "BYOK LLM Provider" },
  { name: "Grok", category: "BYOK LLM Provider" },
  { name: "OpenRouter", category: "Multi-Model Routing" },
  { name: "Cloudflare AI", category: "Workers BGE GraphRAG" },
  { name: "Private TEI", category: "Zero-3rd-Party RAG" },
  { name: "GitHub Issues", category: "Two-Way Spec Sync" },
  { name: "MCP Server", category: "Coding Agent Tools" },
  { name: "PostgreSQL", category: "Database + pgvector" },
  { name: "Upstash Redis", category: "Rate Limiting + Pub/Sub" },
  { name: "Yjs", category: "CRDT Real-Time Sync" },
  { name: "Upstash QStash", category: "Durable Job Queue" },
  { name: "Tectonic LaTeX", category: "Native PDF Compilation" },
  { name: "Mermaid 12.4", category: "Syntax-Repaired Diagrams" },
  { name: "React Flow", category: "Interactive Knowledge Graph" },
];

export function IntegrationsSection() {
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
    <section id="integrations" ref={sectionRef} className="relative py-16 sm:py-20 lg:py-32 overflow-hidden">
      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-12">
        {/* Header */}
        <div
          className={`text-center max-w-3xl mx-auto mb-16 lg:mb-24 transition-all duration-700 ${
            isVisible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-8"
          }`}
        >
          <span className="inline-flex items-center gap-3 text-sm font-mono text-muted-foreground mb-6">
            <span className="w-8 h-px bg-foreground/30" />
            Integrations
            <span className="w-8 h-px bg-foreground/30" />
          </span>
          <h2 className="text-4xl lg:text-6xl font-display tracking-tight mb-6">
            Real infrastructure.
            <br />
            Built for production.
          </h2>
          <p className="text-xl text-muted-foreground">
            Production-grade providers and runtimes powering drafting, collaboration, and export.
          </p>
        </div>

      </div>

      {/* Full-width marquees outside container */}
      <div className="w-full mb-6">
        <div className="flex gap-6 marquee">
          {[...Array(2)].map((_, setIndex) => (
            <div key={setIndex} className="flex gap-6 shrink-0">
              {integrations.map((integration) => (
                <div
                  key={`${integration.name}-${setIndex}`}
                  className="shrink-0 px-8 py-6 border border-foreground/10 hover:border-foreground/30 hover:bg-foreground/[0.02] transition-all duration-300 group"
                >
                  <div className="text-lg font-medium group-hover:translate-x-1 transition-transform">
                    {integration.name}
                  </div>
                  <div className="text-sm text-muted-foreground">{integration.category}</div>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      {/* Reverse marquee */}
      <div className="w-full">
        <div className="flex gap-6 marquee-reverse">
          {[...Array(2)].map((_, setIndex) => (
            <div key={setIndex} className="flex gap-6 shrink-0">
              {[...integrations].reverse().map((integration) => (
                <div
                  key={`${integration.name}-reverse-${setIndex}`}
                  className="shrink-0 px-8 py-6 border border-foreground/10 hover:border-foreground/30 hover:bg-foreground/[0.02] transition-all duration-300 group"
                >
                  <div className="text-lg font-medium group-hover:translate-x-1 transition-transform">
                    {integration.name}
                  </div>
                  <div className="text-sm text-muted-foreground">{integration.category}</div>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
