import { Link } from "react-router-dom";
import { Mail, User, LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";

export function TeamContactSection() {
  return (
    <section id="contato" className="py-20 border-t border-border/50 bg-card/20 scroll-mt-24">
      <div className="container mx-auto px-4">
        <div className="grid lg:grid-cols-2 gap-10 max-w-5xl">
          <div>
            <h2 className="text-2xl md:text-4xl font-bold mb-4">Equipe e contato</h2>
            <p className="text-muted-foreground leading-relaxed mb-6 text-sm md:text-base">
              Abaixo estão apenas as informações confirmadas nos materiais do projeto.
            </p>

            <div className="rounded-2xl border border-border/60 bg-card/60 p-6 space-y-4">
              <div className="flex items-start gap-3">
                <User className="w-4 h-4 text-primary mt-1" />
                <div>
                  <p className="font-medium">Paulo Ricardo Dantas de Lima</p>
                  <p className="text-sm text-muted-foreground">
                    Desenvolvimento do sistema e autoria do projeto
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Mail className="w-4 h-4 text-primary mt-1" />
                <a
                  href="mailto:ricardodelima1988@gmail.com"
                  className="text-sm text-muted-foreground hover:text-foreground transition-colors break-all"
                >
                  ricardodelima1988@gmail.com
                </a>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-border/60 bg-card/60 p-6 flex flex-col justify-between gap-6">
            <div>
              <h3 className="font-semibold mb-2">Acesso ao sistema</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">
                O painel é restrito a contas cadastradas. Durante a apresentação, a demonstração é
                feita pela própria equipe do projeto, em um ambiente de teste, sem exibição de
                dados pessoais de clientes.
              </p>
            </div>
            <Link to="/login" className="w-full">
              <Button variant="outline" className="w-full">
                <LogIn className="w-4 h-4 mr-2" />
                Entrar no sistema
              </Button>
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
