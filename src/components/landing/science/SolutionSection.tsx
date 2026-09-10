import { useState } from "react";
import {
  ClipboardList,
  ChefHat,
  LayoutGrid,
  Receipt,
  ChevronDown,
  Bike,
  Utensils,
} from "lucide-react";
import { cn } from "@/lib/utils";

const USES = [
  {
    icon: ClipboardList,
    title: "Pedidos em um só lugar",
    text: "Balcão, mesa, entrega e WhatsApp entram na mesma lista, com itens, observações e valor.",
  },
  {
    icon: ChefHat,
    title: "Acompanhamento pela cozinha",
    text: "A cozinha vê o que precisa preparar e marca cada etapa até o pedido ficar pronto.",
  },
  {
    icon: LayoutGrid,
    title: "Mesas e contas",
    text: "Cada mesa tem sua sessão de atendimento; a conta só fecha quando o valor está quitado.",
  },
  {
    icon: Receipt,
    title: "Recebimentos e relatórios",
    text: "Os recebimentos são registrados no caixa e aparecem nos totais do período.",
  },
];

const FLOW_MESA = ["Pedido na mesa", "Preparo", "Atendimento", "Conta", "Fechamento"];
const FLOW_BALCAO = ["Pedido no balcão ou entrega", "Preparo", "Retirada ou entrega", "Registro financeiro"];

function FlowRow({
  label,
  icon: Icon,
  steps,
}: {
  label: string;
  icon: typeof Utensils;
  steps: string[];
}) {
  return (
    <div className="rounded-2xl border border-border/60 bg-card/50 p-5">
      <div className="flex items-center gap-2 mb-4 text-primary">
        <Icon className="w-4 h-4" />
        <span className="text-sm font-semibold text-foreground">{label}</span>
      </div>
      <ol className="flex flex-wrap items-stretch gap-2">
        {steps.map((s, i) => (
          <li key={s} className="flex items-center gap-2">
            <span className="inline-flex items-center gap-2 rounded-xl border border-border/60 bg-background/60 px-3 py-2 text-xs sm:text-sm">
              <span className="text-primary font-semibold">{i + 1}</span>
              {s}
            </span>
            {i < steps.length - 1 && <span className="text-border hidden sm:inline">→</span>}
          </li>
        ))}
      </ol>
    </div>
  );
}

const TECH = [
  {
    title: "Interface web",
    text: "Aplicação de página única em React com TypeScript e Tailwind CSS, executada no navegador, com layout responsivo para computador, tablet e celular.",
  },
  {
    title: "Banco de dados",
    text: "Banco relacional PostgreSQL, com funções no próprio banco para as operações que precisam ser atômicas, como abrir e fechar a conta de uma mesa.",
  },
  {
    title: "Regras de acesso",
    text: "Políticas de segurança em nível de linha separam os dados por unidade e por perfil, e as rotinas sensíveis são executadas no servidor.",
  },
  {
    title: "Integrações",
    text: "Funções de servidor tratam mensagens de WhatsApp, geração de cobrança e envio de comprovantes, sem expor credenciais ao navegador.",
  },
];

export function SolutionSection() {
  const [open, setOpen] = useState(false);

  return (
    <section id="solucao" className="py-20 border-t border-border/50 scroll-mt-24">
      <div className="container mx-auto px-4">
        <div className="max-w-3xl mb-12">
          <h2 className="text-2xl md:text-4xl font-bold mb-4">Solução desenvolvida</h2>
          <p className="text-muted-foreground leading-relaxed">
            Um único ambiente para a rotina do restaurante. Cada restaurante cadastrado é uma
            unidade, e todos os registros ficam vinculados a ela.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {USES.map((s) => (
            <div key={s.title} className="rounded-2xl border border-border/60 bg-card/50 p-6">
              <div className="w-11 h-11 rounded-xl bg-primary/10 text-primary flex items-center justify-center mb-4">
                <s.icon className="w-5 h-5" />
              </div>
              <h3 className="font-semibold mb-2">{s.title}</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">{s.text}</p>
            </div>
          ))}
        </div>

        <div className="mt-10 grid lg:grid-cols-2 gap-5">
          <FlowRow label="Atendimento na mesa" icon={Utensils} steps={FLOW_MESA} />
          <FlowRow label="Balcão e entrega" icon={Bike} steps={FLOW_BALCAO} />
        </div>

        <div className="mt-10 rounded-2xl border border-border/60 bg-card/40">
          <button
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="w-full flex items-center justify-between gap-4 p-5 text-left"
          >
            <span className="font-semibold text-sm md:text-base">Como foi desenvolvido</span>
            <ChevronDown
              className={cn("w-4 h-4 text-muted-foreground transition-transform", open && "rotate-180")}
            />
          </button>
          {open && (
            <div className="grid sm:grid-cols-2 gap-5 px-5 pb-6 pt-1 border-t border-border/50">
              {TECH.map((t) => (
                <div key={t.title}>
                  <h4 className="text-sm font-medium mb-1.5">{t.title}</h4>
                  <p className="text-sm text-muted-foreground leading-relaxed">{t.text}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
