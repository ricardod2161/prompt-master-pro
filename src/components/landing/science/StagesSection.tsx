const STAGES = [
  {
    n: "01",
    title: "Delimitação do problema",
    text: "Definição do escopo: quais rotinas de um restaurante o sistema iria cobrir e quais ficariam de fora.",
  },
  {
    n: "02",
    title: "Modelagem dos dados",
    text: "Desenho das tabelas de unidades, produtos, pedidos, mesas, pagamentos e estoque, e das relações entre elas.",
  },
  {
    n: "03",
    title: "Construção das telas",
    text: "Desenvolvimento do cardápio, do lançamento de pedidos, da tela da cozinha, das mesas, do caixa e dos relatórios.",
  },
  {
    n: "04",
    title: "Regras de segurança",
    text: "Aplicação de políticas de acesso por unidade e por perfil, revisão das permissões e proteção das rotinas sensíveis no servidor.",
  },
  {
    n: "05",
    title: "Testes de segurança e de regras",
    text: "Criação de uma base de testes de acesso e de regras de negócio, executada durante as rodadas de correção do sistema.",
  },
  {
    n: "06",
    title: "Correções e revisões",
    text: "Rodadas sucessivas de auditoria interna do código, com correção dos problemas encontrados em pagamentos, sessões de mesa e permissões.",
  },
];

export function StagesSection() {
  return (
    <section id="etapas" className="py-20 border-t border-border/50 scroll-mt-24">
      <div className="container mx-auto px-4">
        <div className="max-w-3xl mb-12">
          <h2 className="text-2xl md:text-4xl font-bold mb-4">Etapas de desenvolvimento</h2>
          <p className="text-muted-foreground leading-relaxed">
            O trabalho foi feito em ciclos: construir uma parte do sistema, testar, corrigir e
            seguir para a próxima.
          </p>
        </div>

        <ol className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
          {STAGES.map((s) => (
            <li key={s.n} className="rounded-2xl border border-border/60 bg-card/50 p-6">
              <span className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-primary/15 text-primary text-base font-bold">
                {s.n}
              </span>
              <h3 className="font-semibold mt-2 mb-2">{s.title}</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">{s.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
