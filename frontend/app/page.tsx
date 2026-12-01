import type { Metadata } from "next";
import dynamic from "next/dynamic";
import { Navigation } from "@/components/landing/navigation";
import { HeroSection } from "@/components/landing/hero-section";
import { FeaturesSection } from "@/components/landing/features-section";
import { HowItWorksSection } from "@/components/landing/how-it-works-section";
import { JsonLd } from "@/components/seo/json-ld";
import { releases } from "@/content/changelog";
import {
  DEFAULT_DESCRIPTION,
  DEFAULT_TITLE,
  buildHomeJsonLd,
  createPageMetadata,
} from "@/lib/seo";

export const metadata: Metadata = createPageMetadata({
  title: DEFAULT_TITLE,
  description: DEFAULT_DESCRIPTION,
  path: "/",
  absoluteTitle: true,
});

const InfrastructureSection = dynamic(() => import("@/components/landing/infrastructure-section").then(mod => mod.InfrastructureSection));
const MetricsSection = dynamic(() => import("@/components/landing/metrics-section").then(mod => mod.MetricsSection));
const IntegrationsSection = dynamic(() => import("@/components/landing/integrations-section").then(mod => mod.IntegrationsSection));
const SecuritySection = dynamic(() => import("@/components/landing/security-section").then(mod => mod.SecuritySection));
const DevelopersSection = dynamic(() => import("@/components/landing/developers-section").then(mod => mod.DevelopersSection));
const CtaSection = dynamic(() => import("@/components/landing/cta-section").then(mod => mod.CtaSection));
const FooterSection = dynamic(() => import("@/components/landing/footer-section").then(mod => mod.FooterSection));

export default function Home() {
  return (
    <main className="relative min-h-screen overflow-x-hidden noise-overlay">
      <JsonLd id="sra-home-jsonld" data={buildHomeJsonLd(releases[0])} />
      <Navigation />
      <HeroSection />
      <FeaturesSection />
      <HowItWorksSection />
      <InfrastructureSection />
      <MetricsSection />
      <IntegrationsSection />
      <SecuritySection />
      <DevelopersSection />
      <CtaSection />
      <FooterSection />
    </main>
  );
}
