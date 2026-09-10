import { ArrowUpRight } from "lucide-react";

const STEPS = [
  "Concluir a correção da integração com WhatsApp e comprovar o envio e o recebimento de mensagens.",
  "Aplicar o sistema em um restaurante, acompanhando o uso durante um período definido.",
  "Coletar dados de uso e o retorno da equipe do restaurante, com registro documentado.",
  "Comparar tempos e registros antes e depois do uso, para só então falar em ganhos medidos.",
  "Validar a impressão térmica e os pagamentos eletrônicos em ambiente real.",
  "Avaliar acessibilidade e desempenho em aparelhos de menor capacidade.",
];

export function NextStepsSection() {
  return (
    <section id="proximos-passos" className="py-20 border-t border-border/50">
      <div className="container mx-auto px-4">
        <div className="max-w-3xl mb-10">
          <h2 className="text-2xl md:text-4xl font-bold mb-4">Próximos passos</h2>
          <p className="text-muted-foreground leading-relaxed">
            Continuidade prevista para o projeto. Nenhum dos itens abaixo foi realizado até o
            momento.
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
