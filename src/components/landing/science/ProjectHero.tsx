import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ArrowRight, MapPin, FlaskConical } from "lucide-react";

function scrollTo(id: string) {
  document.querySelector(id)?.scrollIntoView({ behavior: "smooth" });
}

export function ProjectHero() {
  return (
    <section id="projeto" className="relative overflow-hidden pt-28 pb-20 lg:pt-36 lg:pb-28">
      <div className="absolute inset-0 -z-10">
        <div className="absolute inset-0 bg-gradient-to-br from-background via-background to-primary/5" />
        <div className="absolute top-0 right-0 w-[480px] h-[480px] bg-primary/10 rounded-full blur-3xl" />
      </div>

      <div className="container mx-auto px-4">
        <div className="max-w-4xl">
          <div className="flex flex-wrap items-center gap-2 mb-6">
            <Badge variant="outline" className="px-3 py-1 border-primary/30 bg-primary/5">
              <FlaskConical className="w-3.5 h-3.5 mr-1.5 text-primary" />
              Projeto científico
            </Badge>
            <Badge variant="outline" className="px-3 py-1">
              <MapPin className="w-3.5 h-3.5 mr-1.5" />
              Mossoró — Rio Grande do Norte
            </Badge>
          </div>

          <h1 className="text-3xl md:text-5xl lg:text-6xl font-bold tracking-tight mb-6">
            <span className="bg-gradient-to-r from-foreground to-foreground/70 bg-clip-text text-transparent">
              RestaurantOS:
            </span>{" "}
            <span className="bg-gradient-to-r from-primary to-primary/70 bg-clip-text text-transparent">
              um sistema web de gestão para restaurantes
            </span>
          </h1>

          <p className="text-base md:text-lg text-muted-foreground leading-relaxed mb-4 max-w-3xl">
            Este é um projeto de desenvolvimento de software. Construímos uma aplicação web que
            reúne, em um único ambiente, o registro de pedidos, o acompanhamento na cozinha, o
            controle de mesas, o caixa e o estoque de um restaurante.
          </p>
          <p className="text-sm md:text-base text-muted-foreground leading-relaxed mb-8 max-w-3xl">
            Todo o conteúdo desta página descreve apenas o que foi efetivamente construído e
            testado no ambiente do próprio projeto. Cada funcionalidade está marcada como
            <span className="text-foreground font-medium"> implementada</span>,
            <span className="text-foreground font-medium"> em teste</span> ou
            <span className="text-foreground font-medium"> proposta futura</span>.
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
              Veja as funcionalidades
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
      </div>
    </section>
  );
}
