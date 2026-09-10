import { Check, Info } from "lucide-react";

const RESULTS = [
  {
    title: "Módulos desenvolvidos",
    text: "Cardápio, pedidos, tela da cozinha, mesas e contas, caixa, estoque, relatórios, controle de acesso e atendimento por WhatsApp.",
  },
  {
    title: "Fluxos integrados",
    text: "É possível percorrer, de ponta a ponta, o caminho de um atendimento: cadastro do cardápio, pedido, preparo, entrega ou conta da mesa, recebimento e relatório.",
  },
  {
    title: "Organização dos registros",
    text: "Os dados ficam separados por unidade e, no salão, por sessão de atendimento da mesa, de modo que cada conta corresponde a uma ocupação específica.",
  },
  {
    title: "Rotinas críticas no servidor",
    text: "Fechamento de conta, liberação de mesa e confirmação de pagamento são executados no servidor, o que evita registros pela metade.",
  },
  {
    title: "Recursos apresentados na demonstração",
    text: "Pedido pelo QR Code da mesa, acompanhamento do pedido pelo cliente, atendimento por WhatsApp e emissão de cobrança Pix.",
  },
  {
    title: "Verificações de segurança",
    text: "O projeto mantém uma base de testes de regras de acesso e de negócio, executada durante as rodadas de correção do sistema.",
  },
];

const SCOPE = [
  "O que foi avaliado até aqui é o funcionamento do sistema: se cada fluxo executa o que se propõe e se os registros ficam corretos e isolados por unidade.",
  "Funcionalidade e impacto são coisas diferentes. Esta página não apresenta ganhos de produtividade, economia ou redução de erros, porque essas medições exigem comparação antes e depois em uso real.",
  "A conferência dos pagamentos eletrônicos ainda depende de confirmação do operador, e a impressão térmica depende do equipamento instalado no restaurante.",
];

export function ResultsSection() {
  return (
    <section id="resultados" className="py-20 border-t border-border/50 bg-card/20 scroll-mt-24">
      <div className="container mx-auto px-4">
        <div className="max-w-3xl mb-12">
          <h2 className="text-2xl md:text-4xl font-bold mb-4">Resultados do desenvolvimento</h2>
          <p className="text-muted-foreground leading-relaxed">
            O que foi construído e pode ser demonstrado ao vivo durante a apresentação.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {RESULTS.map((r) => (
            <div key={r.title} className="rounded-2xl border border-primary/25 bg-primary/5 p-5">
              <div className="flex items-center gap-2 mb-2">
                <Check className="w-4 h-4 text-primary shrink-0" />
                <h3 className="font-semibold text-sm">{r.title}</h3>
              </div>
              <p className="text-sm text-muted-foreground leading-relaxed">{r.text}</p>
            </div>
          ))}
        </div>

        <div className="mt-10 rounded-2xl border border-border/60 bg-card/50 p-6 max-w-4xl">
          <div className="flex items-center gap-2 mb-3">
            <Info className="w-4 h-4 text-muted-foreground" />
            <h3 className="font-semibold text-sm">Escopo da avaliação</h3>
          </div>
          <ul className="space-y-2.5">
            {SCOPE.map((s) => (
              <li key={s} className="text-sm text-muted-foreground leading-relaxed">
                {s}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
