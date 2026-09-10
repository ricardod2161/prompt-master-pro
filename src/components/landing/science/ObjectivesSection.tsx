import { Target, CheckCircle2 } from "lucide-react";

const SPECIFIC = [
  "Registrar pedidos de balcão, mesa e entrega em uma base de dados única.",
  "Exibir os pedidos para a cozinha em uma tela própria, com as etapas de preparo.",
  "Controlar a ocupação das mesas e manter cada conta ligada à sua sessão de atendimento.",
  "Registrar recebimentos e o fechamento do caixa.",
  "Controlar itens de estoque e suas movimentações.",
  "Aplicar regras de acesso por usuário e por unidade, de modo que cada restaurante veja apenas os próprios dados.",
  "Permitir que o cliente acompanhe o pedido por um endereço público com identificador próprio.",
];

export function ObjectivesSection() {
  return (
    <section id="objetivos" className="py-20 border-t border-border/50 bg-card/20 scroll-mt-24">
      <div className="container mx-auto px-4">
        <div className="grid lg:grid-cols-2 gap-10 lg:gap-16">
          <div>
            <h2 className="text-2xl md:text-4xl font-bold mb-6">Objetivos</h2>
            <div className="rounded-2xl border border-primary/30 bg-primary/5 p-6">
              <div className="flex items-center gap-2 mb-3 text-primary">
                <Target className="w-5 h-5" />
                <span className="font-semibold">Objetivo geral</span>
              </div>
              <p className="text-sm md:text-base leading-relaxed text-muted-foreground">
                Desenvolver um sistema web que centralize o registro e o acompanhamento das
                operações de um restaurante, do pedido ao fechamento da conta, funcionando em
                computador, tablet e celular por meio do navegador.
              </p>
            </div>
          </div>

          <div>
            <h3 className="font-semibold text-lg mb-4">Objetivos específicos</h3>
            <ul className="space-y-3">
              {SPECIFIC.map((item) => (
                <li key={item} className="flex gap-3 text-sm text-muted-foreground leading-relaxed">
                  <CheckCircle2 className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
