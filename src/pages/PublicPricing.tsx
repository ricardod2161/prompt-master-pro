import { Link, useNavigate } from "react-router-dom";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/brand/Logo";
import { PricingCard } from "@/components/subscription/PricingCard";
import { PlanComparisonTable } from "@/components/subscription/PlanComparisonTable";
import { FAQSection } from "@/components/landing/FAQSection";
import { CTASection } from "@/components/landing/CTASection";
import { LandingFooter } from "@/components/landing/LandingFooter";
import { SUBSCRIPTION_TIERS, SubscriptionTier } from "@/lib/subscription-tiers";

/**
 * Public pricing page (no login required).
 * Plan cards and prices come from the same source as the internal
 * pricing page (SUBSCRIPTION_TIERS + PricingCard). Subscribing
 * requires an account, so the CTA sends visitors to /login.
 */
export default function PublicPricing() {
  const navigate = useNavigate();
  const tiers = Object.entries(SUBSCRIPTION_TIERS) as [SubscriptionTier, (typeof SUBSCRIPTION_TIERS)[SubscriptionTier]][];

  const goToLogin = () => navigate("/login");

  return (
    <div className="min-h-screen bg-background">
      {/* Simple public header */}
      <header className="border-b border-border/50 bg-background/85 backdrop-blur-lg">
        <div className="container mx-auto px-4">
          <div className="flex items-center justify-between h-16 lg:h-20">
            <Link to="/">
              <Logo size="sm" />
            </Link>
            <div className="flex items-center gap-2">
              <Link to="/">
                <Button variant="ghost" size="sm">
                  Voltar
                </Button>
              </Link>
              <Link to="/login">
                <Button size="sm">Entrar</Button>
              </Link>
            </div>
          </div>
        </div>
      </header>

      <main className="container mx-auto px-4 py-12">
        {/* Header */}
        <div className="text-center max-w-3xl mx-auto mb-14">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full bg-primary/10 px-4 py-1.5 text-sm font-medium text-primary">
            <Sparkles className="h-4 w-4" />
            Planos e Preços
          </div>
          <h1 className="text-3xl md:text-4xl lg:text-5xl font-bold mb-4">
            Escolha o Plano Ideal para seu{" "}
            <span className="bg-gradient-to-r from-primary to-primary/60 bg-clip-text text-transparent">
              Restaurante
            </span>
          </h1>
          <p className="text-lg text-muted-foreground">
            Comece grátis por 30 dias. Pagamento via Pix, Cartão ou Boleto com segurança pelo Asaas.
          </p>
        </div>

        {/* Pricing Cards */}
        <div className="grid gap-6 sm:gap-8 md:grid-cols-2 lg:grid-cols-3 mb-16 max-w-6xl mx-auto pt-4">
          {tiers.map(([tier, config], index) => (
            <PricingCard
              key={tier}
              tier={tier}
              config={config}
              currentTier={null}
              isLoading={false}
              onSubscribe={goToLogin}
              onManage={goToLogin}
              index={index}
            />
          ))}
        </div>

        {/* Comparison Table */}
        <div className="mb-4 max-w-6xl mx-auto">
          <div className="text-center mb-6">
            <h2 className="text-xl sm:text-2xl font-bold">Comparativo de Planos</h2>
            <p className="text-muted-foreground text-sm mt-1">Veja tudo que cada plano oferece</p>
          </div>
          <PlanComparisonTable />
        </div>
      </main>

      <FAQSection />
      <CTASection />
      <LandingFooter />
    </div>
  );
}
