import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ArrowRight, CheckCircle2, MessageCircle } from "lucide-react";
import { trackPixelEvent } from "@/hooks/usePixelTracking";
import painel from "@/assets/tela-painel.jpg";
import { DEMO_WHATSAPP_URL } from "@/lib/contact";

const TRUST_ITEMS = [
  "Teste grátis por 14 dias",
  "Sem cartão de crédito",
  "Funciona no navegador — sem instalar nada",
  "Suporte em português",
];

export function HeroSection() {
  return (
    <section className="relative overflow-hidden pt-28 lg:pt-36 pb-16 lg:pb-24">
      {/* Background */}
      <div className="absolute inset-0 -z-10">
        <div className="absolute inset-0 bg-gradient-to-b from-primary/[0.07] via-background to-background" />
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[900px] h-[420px] bg-primary/10 rounded-full blur-3xl" />
        <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:64px_64px]" />
      </div>

      <div className="container mx-auto px-4">
        <div className="grid lg:grid-cols-2 gap-12 lg:gap-16 items-center max-w-6xl mx-auto">
          {/* Copy */}
          <div className="text-center lg:text-left">
            <div className="inline-flex items-center gap-2 mb-6 animate-fade-in">
              <Badge variant="outline" className="px-4 py-2 text-sm border-primary/30 bg-primary/5">
                Sistema de gestão para restaurantes, bares e lanchonetes
              </Badge>
            </div>

            <h1 className="text-4xl md:text-5xl xl:text-6xl font-bold tracking-tight mb-6 animate-fade-in leading-[1.08]">
              Do pedido ao fechamento do caixa,{" "}
              <span className="bg-gradient-to-r from-primary to-primary/70 bg-clip-text text-transparent">
                em um só sistema
              </span>
            </h1>

            <p className="text-lg md:text-xl text-muted-foreground mb-8 animate-fade-in leading-relaxed">
              O RestaurantOS reúne mesas e comandas, cardápio digital, PDV, tela da
              cozinha, delivery, caixa e estoque na mesma tela — para a sua equipe
              parar de anotar em papel e trabalhar com a mesma informação.
            </p>

            <div className="flex flex-col sm:flex-row items-center justify-center lg:justify-start gap-4 mb-8 animate-fade-in">
              <Link to="/login" onClick={() => trackPixelEvent("StartTrial", { content_name: "hero_cta" })}>
                <Button size="lg" className="group h-12 px-8 text-base w-full sm:w-auto">
                  Testar grátis por 14 dias
                  <ArrowRight className="ml-2 h-4 w-4 transition-transform group-hover:translate-x-1" />
                </Button>
              </Link>
              <a href={DEMO_WHATSAPP_URL} target="_blank" rel="noreferrer">
                <Button variant="outline" size="lg" className="h-12 px-8 text-base w-full sm:w-auto">
                  <MessageCircle className="mr-2 h-4 w-4" />
                  Pedir uma demonstração
                </Button>
              </a>
            </div>

            <div className="flex flex-wrap items-center justify-center lg:justify-start gap-x-5 gap-y-2 text-sm text-muted-foreground animate-fade-in">
              {TRUST_ITEMS.map((item) => (
                <span key={item} className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-primary" />
                  {item}
                </span>
              ))}
            </div>
          </div>

          {/* Real product screenshot */}
          <div className="relative animate-fade-in">
            <div className="absolute -inset-4 bg-primary/10 rounded-3xl blur-2xl" />
            <figure className="relative">
              <div className="rounded-2xl border border-border/60 bg-card overflow-hidden shadow-2xl">
                <div className="flex items-center gap-2 px-4 py-3 border-b border-border/50 bg-muted/30">
                  <div className="flex gap-1.5">
                    <div className="w-3 h-3 rounded-full bg-red-500/80" />
                    <div className="w-3 h-3 rounded-full bg-yellow-500/80" />
                    <div className="w-3 h-3 rounded-full bg-green-500/80" />
                  </div>
                  <div className="flex-1 flex justify-center">
                    <div className="px-4 py-1 rounded-md bg-background/50 text-xs text-muted-foreground">
                      restaurantos-neon-tau.vercel.app
                    </div>
                  </div>
                </div>
                <img
                  src={painel}
                  alt="Painel do RestaurantOS com indicadores de faturamento, pedidos e vendas por hora"
                  className="w-full h-auto block"
                  loading="eager"
                />
              </div>
              <figcaption className="text-xs text-muted-foreground text-center mt-3">
                Captura real do painel do sistema, em ambiente de demonstração.
              </figcaption>
            </figure>
          </div>
        </div>
      </div>
    </section>
  );
}
