import { LandingNavbar } from "@/components/landing/LandingNavbar";
import { ProjectHero } from "@/components/landing/science/ProjectHero";
import { SystemShowcaseSection } from "@/components/landing/science/SystemShowcaseSection";
import { ProblemSection } from "@/components/landing/science/ProblemSection";
import { ObjectivesSection } from "@/components/landing/science/ObjectivesSection";
import { SolutionSection } from "@/components/landing/science/SolutionSection";
import { FeatureStatusSection } from "@/components/landing/science/FeatureStatusSection";
import { StagesSection } from "@/components/landing/science/StagesSection";
import { ResultsSection } from "@/components/landing/science/ResultsSection";
import { NextStepsSection } from "@/components/landing/science/NextStepsSection";
import { TeamContactSection } from "@/components/landing/science/TeamContactSection";
import { LandingFooter } from "@/components/landing/LandingFooter";
import { PresentationMode } from "@/components/presentation/PresentationMode";

export default function Projeto() {
  return (
    <div className="min-h-screen bg-background">
      <LandingNavbar variant="science" />

      <main>
        <ProjectHero />
        <SystemShowcaseSection />
        <ProblemSection />
        <ObjectivesSection />
        <SolutionSection />
        <FeatureStatusSection />
        <StagesSection />
        <ResultsSection />
        <NextStepsSection />
        <TeamContactSection />
      </main>

      <LandingFooter variant="science" />
      <PresentationMode />
    </div>
  );
}
