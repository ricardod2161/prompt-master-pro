import { useCallback } from "react";
import { Link } from "react-router-dom";
import { Check, Sparkles, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useIntersectionObserver } from "@/hooks/useIntersectionObserver";
import { trackPixelEvent } from "@/hooks/usePixelTracking";
import { SUBSCRIPTION_TIERS, SubscriptionTier } from "@/lib/subscription-tiers";
import { FEATURE_AVAILABILITY } from "@/lib/feature-availability";

const PLAN_DESCRIPTIONS: Record<SubscriptionTier, string> = {
  starter: "Para pequenos restaurantes",
  pro: "Para restaurantes em crescimento",
  enterprise: "Para redes e franquias",
};

const PLANS = (Object.entries(SUBSCRIPTION_TIERS) as [SubscriptionTier, (typeof SUBSCRIPTION_TIERS)[SubscriptionTier]][]).map(
  ([tier, config]) => ({
    tier,
    name: config.name,
    description: PLAN_DESCRIPTIONS[tier],
    price: String(config.price),
    features: config.features,
    popular: !!config.popular,
  })
);

export function PricingPreview() {
  const handlePricingView = useCallback(() => {
    trackPixelEvent("ViewContent", {
      content_name: "pricing_section",
      content_type: "pricing",
    });
  }, []);

  const { ref: sectionRef } = useIntersectionObserver<HTMLElement>({
    threshold: 0.3,
    onIntersect: handlePricingView,
    triggerOnce: true,
  });

  return (
    <section ref={sectionRef} id="pricing" className="py-24 relative overflow-hidden">
      {/* Background */}
      <div className="absolute inset-0 -z-10">
        <div className="absolute inset-0 bg-gradient-to-b from-background via-primary/5 to-background" />
      </div>

      <div className="container mx-auto px-4">
        {/* Header */}
        <div className="text-center max-w-3xl mx-auto mb-16">
          <Badge variant="outline" className="mb-4 px-4 py-1">
            <Sparkles className="w-4 h-4 mr-2" />
            Teste grátis por 30 dias
          </Badge>
          <h2 className="text-3xl md:text-4xl lg:text-5xl font-bold mb-4">
            Planos por{" "}
            <span className="bg-gradient-to-r from-primary to-primary/70 bg-clip-text text-transparent">
              tamanho de operação
            </span>
          </h2>
          <p className="text-lg text-muted-foreground">
            Escolha o plano ideal para o tamanho do seu restaurante.
            Sem taxa de adesão, cancele quando quiser.
          </p>
        </div>

        {/* Pricing Cards */}
        <div className="grid md:grid-cols-3 gap-6 max-w-5xl mx-auto">
          {PLANS.map((plan) => (
            <div
              key={plan.name}
              className={cn(
                "relative rounded-2xl border p-6 transition-all duration-300",
                plan.popular
                  ? "border-primary bg-card shadow-lg shadow-primary/10 scale-105"
                  : "border-border/50 bg-card/50 hover:border-border hover:shadow-lg"
              )}
            >
              {/* Popular Badge */}
              {plan.popular && (
                <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                  <Badge className="bg-primary text-primary-foreground">
                    Mais Popular
                  </Badge>
                </div>
              )}

              {/* Plan Header */}
              <div className="text-center mb-6">
                <h3 className="text-xl font-bold mb-1">{plan.name}</h3>
                <p className="text-sm text-muted-foreground">{plan.description}</p>
              </div>

              {/* Price */}
              <div className="text-center mb-6">
                <div className="flex items-baseline justify-center gap-1">
                  <span className="text-sm text-muted-foreground">R$</span>
                  <span className="text-4xl font-bold">{plan.price}</span>
                  <span className="text-muted-foreground">/mês</span>
                </div>
              </div>

              {/* Features */}
              <ul className="space-y-3 mb-6">
                {plan.features.map((feature) => (
                  <li key={feature} className="flex items-center gap-2 text-sm">
                    <Check className="w-4 h-4 text-primary flex-shrink-0" />
                    <span className="text-muted-foreground">{feature}</span>
                  </li>
                ))}
              </ul>

              {/* CTA */}
              {plan.tier === "enterprise" && !FEATURE_AVAILABILITY.enterprisePlan ? (
                <Button className="w-full" variant="secondary" disabled>
                  Em breve
                </Button>
              ) : (
                <Link to="/login">
                  <Button
                    className={cn(
                      "w-full",
                      plan.popular ? "bg-primary" : "bg-secondary text-secondary-foreground"
                    )}
                  >
                    Começar Agora
                  </Button>
                </Link>
              )}
            </div>
          ))}
        </div>

        {/* Transparency note */}
        <p className="text-center text-sm text-muted-foreground max-w-2xl mx-auto mt-10">
          Valores vigentes (Starter R$ 99, Pro R$ 199, Enterprise R$ 399) com{" "}
          <strong>30 dias grátis</strong> para testar. Pagamento via Pix, Cartão
          ou Boleto processado com segurança pelo Asaas.
        </p>

        {/* Link to Full Pricing */}
        <div className="text-center mt-8">
          <Link
            to="/pricing"
            className="inline-flex items-center gap-2 text-primary hover:underline"
          >
            Ver comparação completa de planos
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </div>
    </section>
  );
}
