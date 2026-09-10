import { Link } from "react-router-dom";
import { Mail } from "lucide-react";
import { Logo } from "@/components/brand/Logo";

const SECTIONS = [
  { label: "Apresentação do projeto", href: "#projeto" },
  { label: "O sistema na prática", href: "#na-pratica" },
  { label: "Problema", href: "#problema" },
  { label: "Objetivos", href: "#objetivos" },
  { label: "Solução desenvolvida", href: "#solucao" },
  { label: "Funcionalidades do sistema", href: "#funcionalidades" },
  { label: "Etapas", href: "#etapas" },
  { label: "Resultados do desenvolvimento", href: "#resultados" },
  { label: "Evolução do projeto", href: "#proximos-passos" },
];

export function LandingFooter() {
  const scrollToSection = (href: string) => {
    document.querySelector(href)?.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <footer className="border-t border-border/50 bg-card/30">
      <div className="container mx-auto px-4 py-14">
        <div className="grid md:grid-cols-3 gap-10">
          <div>
            <Link to="/" className="mb-4 inline-block">
              <Logo size="sm" />
            </Link>
            <p className="text-sm text-muted-foreground max-w-xs">
              Sistema web de gestão para restaurantes, desenvolvido como projeto científico e
              apresentado em Mossoró, Rio Grande do Norte.
            </p>
            <div className="flex items-center gap-2 text-sm text-muted-foreground mt-4">
              <Mail className="w-4 h-4" />
              <a
                href="mailto:ricardodelima1988@gmail.com"
                className="hover:text-foreground transition-colors break-all"
              >
                ricardodelima1988@gmail.com
              </a>
            </div>
          </div>

          <div>
            <h4 className="font-semibold mb-4">Seções</h4>
            <ul className="space-y-2">
              {SECTIONS.map((s) => (
                <li key={s.href}>
                  <button
                    onClick={() => scrollToSection(s.href)}
                    className="text-sm text-muted-foreground hover:text-foreground transition-colors text-left"
                  >
                    {s.label}
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h4 className="font-semibold mb-4">Informações</h4>
            <ul className="space-y-2">
              <li>
                <Link
                  to="/privacy"
                  className="text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  Privacidade
                </Link>
              </li>
              <li>
                <Link
                  to="/terms"
                  className="text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  Termos de uso
                </Link>
              </li>
              <li>
                <Link
                  to="/login"
                  className="text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  Acesso ao sistema
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 pt-8 border-t border-border/50">
          <p className="text-sm text-muted-foreground">
            © {new Date().getFullYear()} Paulo Ricardo Dantas de Lima — RestaurantOS. Projeto
            acadêmico; conteúdo desta página limitado ao que foi efetivamente desenvolvido e
            testado.
          </p>
        </div>
      </div>
    </footer>
  );
}
