import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ArrowRight, MapPin } from "lucide-react";
import painel from "@/assets/tela-painel.jpg";

function scrollTo(id: string) {
  document.querySelector(id)?.scrollIntoView({ behavior: "smooth" });
}

export function ProjectHero() {
  return (
    <section id="projeto" className="relative overflow-hidden pt-28 pb-16 lg:pt-36 lg:pb-24 scroll-mt-24">
      <div className="absolute inset-0 -z-10">
        <div className="absolute inset-0 bg-gradient-to-br from-background via-background to-primary/5" />
        <div className="absolute top-0 right-0 w-[520px] h-[520px] bg-primary/10 rounded-full blur-3xl" />
      </div>

      <div className="container mx-auto px-4">
        <div className="max-w-3xl">
          <p className="inline-flex items-center gap-2 text-xs md:text-sm font-medium text-muted-foreground mb-6">
            <MapPin className="w-3.5 h-3.5 text-primary" />
            Projeto científico
            <span className="text-border">•</span>
            Apresentação em Mossoró/RN
          </p>

          <h1 className="text-3xl md:text-5xl lg:text-6xl font-bold tracking-tight mb-6">
            <span className="bg-gradient-to-r from-foreground to-foreground/70 bg-clip-text text-transparent">
              RestaurantOS —
            </span>{" "}
            <span className="bg-gradient-to-r from-primary to-primary/70 bg-clip-text text-transparent">
              gestão integrada do pedido ao atendimento
            </span>
          </h1>

          <p className="text-base md:text-lg text-muted-foreground leading-relaxed mb-8 max-w-2xl">
            Um sistema web que reúne pedidos, cozinha, mesas, caixa, estoque e comunicação por
            WhatsApp em um único ambiente.
          </p>

          <div className="flex flex-col sm:flex-row gap-3">
            <Button size="lg" className="group h-12 px-7" onClick={() => scrollTo("#problema")}>
              Conheça o projeto
              <ArrowRight className="ml-2 h-4 w-4 transition-transform group-hover:translate-x-1" />
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="h-12 px-7"
              onClick={() => scrollTo("#funcionalidades")}
            >
              Explore as funcionalidades
            </Button>
          </div>

          <p className="mt-6 text-xs text-muted-foreground">
            Usuários do sistema podem{" "}
            <Link to="/login" className="underline underline-offset-4 hover:text-foreground">
              acessar o painel
            </Link>
            .
          </p>
        </div>

        <figure className="mt-12 lg:mt-16">
          <div className="rounded-2xl border border-border/60 bg-card/40 p-2 shadow-2xl overflow-hidden">
            <img
              src={painel}
              alt="Painel do RestaurantOS com indicadores de faturamento, pedidos e vendas por hora"
              className="w-full rounded-xl"
              loading="eager"
              width={2880}
              height={1180}
            />
          </div>
          <figcaption className="mt-3 text-xs text-muted-foreground">
            Captura real do painel, feita em ambiente de demonstração, sem dados pessoais de
            clientes.
          </figcaption>
        </figure>
      </div>
    </section>
  );
}
