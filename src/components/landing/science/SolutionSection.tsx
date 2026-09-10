import { Layers, Database, ShieldCheck, Smartphone } from "lucide-react";

const STACK = [
  {
    icon: Layers,
    title: "Interface web",
    text: "Aplicação de página única construída em React com TypeScript e Tailwind CSS, executada no navegador.",
  },
  {
    icon: Database,
    title: "Banco de dados",
    text: "Banco relacional PostgreSQL, com funções no próprio banco para as operações que precisam ser atômicas, como abrir e fechar a conta de uma mesa.",
  },
  {
    icon: ShieldCheck,
    title: "Regras de acesso",
    text: "Políticas de segurança em nível de linha separam os dados por unidade e por perfil de usuário. Funções de servidor tratam as rotinas sensíveis.",
  },
  {
    icon: Smartphone,
    title: "Uso em qualquer tela",
    text: "Layout responsivo para computador, tablet e celular, e instalação opcional como aplicativo a partir do navegador.",
  },
];

export function SolutionSection() {
  return (
    <section id="solucao" className="py-20 border-t border-border/50">
      <div className="container mx-auto px-4">
        <div className="max-w-3xl mb-12">
          <h2 className="text-2xl md:text-4xl font-bold mb-4">Solução desenvolvida</h2>
          <p className="text-muted-foreground leading-relaxed">
            O sistema foi construído como uma aplicação web ligada a um banco de dados na nuvem.
            Cada restaurante cadastrado é uma unidade, e todos os registros — pedidos, mesas,
            pagamentos e estoque — ficam vinculados a essa unidade.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {STACK.map((s) => (
            <div key={s.title} className="rounded-2xl border border-border/60 bg-card/50 p-6">
              <div className="w-11 h-11 rounded-xl bg-primary/10 text-primary flex items-center justify-center mb-4">
                <s.icon className="w-5 h-5" />
              </div>
              <h3 className="font-semibold mb-2">{s.title}</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">{s.text}</p>
            </div>
          ))}
        </div>

        <div className="mt-10 rounded-2xl border border-border/60 bg-card/40 p-6 overflow-x-auto">
          <h3 className="font-semibold mb-4 text-sm">Fluxo de um atendimento no sistema</h3>
          <pre className="text-[11px] sm:text-xs leading-5 text-muted-foreground font-mono whitespace-pre">{`Pedido (balcão | mesa | entrega)
   └─> Registro no banco, vinculado à unidade e à sessão da mesa
          └─> Tela da cozinha: em preparo -> pronto
                 └─> Entrega ou retirada
                        └─> Conta da mesa -> pagamento registrado -> mesa liberada
                               └─> Relatórios do período`}</pre>
        </div>
      </div>
    </section>
  );
}
