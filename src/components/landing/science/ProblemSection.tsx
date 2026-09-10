import { ClipboardX, Split, EyeOff } from "lucide-react";

const PROBLEMS = [
  {
    icon: ClipboardX,
    title: "Anotações manuais",
    text: "Pedidos anotados em papel podem se perder, ficar ilegíveis ou chegar à cozinha fora de ordem.",
  },
  {
    icon: Split,
    title: "Informação espalhada",
    text: "Salão, cozinha, caixa e entregas costumam usar registros separados, o que dificulta juntar os dados de um mesmo atendimento.",
  },
  {
    icon: EyeOff,
    title: "Pouca visibilidade",
    text: "Sem registro digital, é trabalhoso saber o que foi vendido, quanto tempo cada pedido levou e qual mesa ainda tem conta aberta.",
  },
];

export function ProblemSection() {
  return (
    <section id="problema" className="py-20 border-t border-border/50 scroll-mt-24">
      <div className="container mx-auto px-4">
        <div className="max-w-3xl mb-12">
          <h2 className="text-2xl md:text-4xl font-bold mb-4">Problema investigado</h2>
          <p className="text-muted-foreground leading-relaxed">
            O ponto de partida do projeto é uma dificuldade comum na operação de pequenos
            restaurantes: a informação do atendimento fica fragmentada entre papel, aplicativos
            diferentes e a memória da equipe. A descrição abaixo é a delimitação do problema
            adotada pelo projeto, e não resultado de pesquisa de campo.
          </p>
        </div>

        <div className="grid md:grid-cols-3 gap-6">
          {PROBLEMS.map((p) => (
            <div
              key={p.title}
              className="rounded-2xl border border-border/60 bg-card/50 p-6 backdrop-blur-sm"
            >
              <div className="w-11 h-11 rounded-xl bg-primary/10 text-primary flex items-center justify-center mb-4">
                <p.icon className="w-5 h-5" />
              </div>
              <h3 className="font-semibold mb-2">{p.title}</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">{p.text}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
