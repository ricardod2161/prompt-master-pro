import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ArrowRight, CheckCircle2, MessageCircle } from "lucide-react";
import { trackPixelEvent } from "@/hooks/usePixelTracking";
import { DEMO_WHATSAPP_URL } from "@/lib/contact";

const GUARANTEES = [
  "Sem cartão de crédito",
  "14 dias grátis",
  "Cancele quando quiser",
  "Suporte em português",
];

export function CTASection() {
  return (
    <section className="py-24 relative overflow-hidden">
      <div className="absolute inset-0 -z-10">
        <div className="absolute inset-0 bg-gradient-to-br from-primary/20 via-primary/10 to-background" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-primary/10 rounded-full blur-3xl" />
      </div>

      <div className="container mx-auto px-4">
        <div className="max-w-4xl mx-auto text-center">
          <h2 className="text-3xl md:text-4xl lg:text-5xl font-bold mb-6">
            Veja o RestaurantOS{" "}
            <span className="bg-gradient-to-r from-primary to-primary/70 bg-clip-text text-transparent">
              funcionando
            </span>{" "}
            na sua operação
          </h2>

          <p className="text-lg md:text-xl text-muted-foreground mb-8 max-w-2xl mx-auto">
            Teste grátis por 14 dias com o seu cardápio e as suas mesas — ou peça
            uma demonstração e veja o sistema rodando antes de criar a conta.
          </p>

          <div className="flex flex-col sm:flex-row gap-4 justify-center mb-8">
            <Link
              to="/login"
              onClick={() => {
                trackPixelEvent("StartTrial", { content_name: "cta_section" });
                trackPixelEvent("Lead", { content_name: "cta_section" });
              }}
            >
              <Button size="lg" className="h-14 px-10 text-lg group w-full sm:w-auto">
                Começar o teste grátis
                <ArrowRight className="ml-2 h-5 w-5 transition-transform group-hover:translate-x-1" />
              </Button>
            </Link>
            <a href={DEMO_WHATSAPP_URL} target="_blank" rel="noreferrer">
              <Button variant="outline" size="lg" className="h-14 px-10 text-lg w-full sm:w-auto">
                <MessageCircle className="mr-2 h-5 w-5" />
                Pedir uma demonstração
              </Button>
            </a>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-3">
            {GUARANTEES.map((guarantee) => (
              <div
                key={guarantee}
                className="flex items-center gap-2 text-sm text-muted-foreground"
              >
                <CheckCircle2 className="w-4 h-4 text-primary" />
                {guarantee}
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
