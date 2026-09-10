import { ArrowUpRight } from "lucide-react";

const STEPS = [
  "Acompanhar o uso do sistema na rotina de um restaurante durante um período definido, com registro do que for observado.",
  "Reunir o retorno da equipe que opera o sistema e transformar os pontos levantados em ajustes de interface.",
  "Validar a impressão térmica de pedidos com o equipamento instalado no local.",
  "Concluir a conferência automática dos pagamentos eletrônicos, hoje dependente de confirmação do operador.",
  "Ampliar o atendimento automatizado por WhatsApp, avaliando os casos que ainda exigem intervenção humana.",
  "Avaliar acessibilidade e desempenho em aparelhos de menor capacidade e em conexões instáveis.",
];

export function NextStepsSection() {
  return (
    <section id="proximos-passos" className="py-20 border-t border-border/50 scroll-mt-24">
      <div className="container mx-auto px-4">
        <div className="max-w-3xl mb-10">
          <h2 className="text-2xl md:text-4xl font-bold mb-4">Evolução do projeto</h2>
          <p className="text-muted-foreground leading-relaxed">
            Continuidade prevista para o sistema, a partir do que já está construído.
          </p>
        </div>

        <ul className="grid md:grid-cols-2 gap-4 max-w-4xl">
          {STEPS.map((s) => (
            <li
              key={s}
              className="flex gap-3 rounded-xl border border-border/60 bg-card/50 p-4 text-sm text-muted-foreground leading-relaxed"
            >
              <ArrowUpRight className="w-4 h-4 text-primary shrink-0 mt-0.5" />
              <span>{s}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
