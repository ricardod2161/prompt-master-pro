import { Check, AlertTriangle } from "lucide-react";

const RESULTS = [
  "O sistema está no ar e permite executar, de ponta a ponta, o caminho de um atendimento: cadastro do cardápio, pedido, preparo, conta da mesa, pagamento e relatório.",
  "Os dados de cada restaurante cadastrado ficam separados por unidade, com acesso controlado por login.",
  "As rotinas críticas de conta de mesa e de pagamento passaram a ser executadas no servidor, evitando estados inconsistentes.",
  "A base de testes automatizados do projeto é executada a cada alteração e serve como verificação das regras de acesso e de negócio.",
];

const LIMITS = [
  "O sistema ainda não foi utilizado na rotina de um restaurante real; os testes foram feitos com dados do próprio ambiente de desenvolvimento.",
  "Não há pesquisa de campo, entrevistas, questionários nem avaliação de usuários finais.",
  "Não foram medidos ganhos de tempo, de custo ou de produtividade — essas medições exigem uso real e ainda não existem.",
  "A integração com WhatsApp apresentou falhas e permanece em correção.",
  "Os pagamentos eletrônicos foram exercitados apenas em ambiente de teste, sem operação comercial.",
  "A impressão térmica depende de equipamento específico e não foi validada em ambiente real.",
];

export function ResultsSection() {
  return (
    <section id="resultados" className="py-20 border-t border-border/50 bg-card/20">
      <div className="container mx-auto px-4">
        <div className="max-w-3xl mb-12">
          <h2 className="text-2xl md:text-4xl font-bold mb-4">Resultados e limitações</h2>
          <p className="text-muted-foreground leading-relaxed">
            Os itens abaixo descrevem o que foi efetivamente observado no ambiente do projeto. O
            que ainda não foi verificado aparece como limitação, e não como resultado.
          </p>
        </div>

        <div className="grid lg:grid-cols-2 gap-6">
          <div className="rounded-2xl border border-primary/30 bg-primary/5 p-6">
            <h3 className="font-semibold mb-4">Resultados observados</h3>
            <ul className="space-y-3">
              {RESULTS.map((r) => (
                <li key={r} className="flex gap-3 text-sm text-muted-foreground leading-relaxed">
                  <Check className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                  <span>{r}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-6">
            <h3 className="font-semibold mb-4">Limitações reconhecidas</h3>
            <ul className="space-y-3">
              {LIMITS.map((l) => (
                <li key={l} className="flex gap-3 text-sm text-muted-foreground leading-relaxed">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <span>{l}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
