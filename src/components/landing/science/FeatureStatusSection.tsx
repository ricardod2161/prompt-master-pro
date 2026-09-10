import { cn } from "@/lib/utils";
import { CheckCircle2, FlaskConical, Lightbulb } from "lucide-react";

type Status = "pronto" | "teste" | "futuro";

const STATUS_META: Record<Status, { label: string; icon: typeof CheckCircle2; className: string }> = {
  pronto: {
    label: "Implementado",
    icon: CheckCircle2,
    className: "bg-primary/10 text-primary border-primary/30",
  },
  teste: {
    label: "Em teste",
    icon: FlaskConical,
    className: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30",
  },
  futuro: {
    label: "Proposta futura",
    icon: Lightbulb,
    className: "bg-muted text-muted-foreground border-border",
  },
};

const ITEMS: { title: string; text: string; status: Status }[] = [
  {
    title: "Cardápio digital",
    text: "Cadastro de categorias, produtos, preços e variações, com o cardápio exibido para consulta.",
    status: "pronto",
  },
  {
    title: "Registro de pedidos",
    text: "Lançamento de pedidos de balcão, mesa e entrega, com itens, observações e histórico.",
    status: "pronto",
  },
  {
    title: "Tela da cozinha (KDS)",
    text: "Lista dos pedidos por etapa de preparo, com aviso sonoro na chegada de novos pedidos.",
    status: "pronto",
  },
  {
    title: "Mesas e contas",
    text: "Controle de ocupação, sessão de atendimento por mesa e bloqueio da liberação enquanto houver conta em aberto.",
    status: "pronto",
  },
  {
    title: "Caixa",
    text: "Abertura e fechamento de caixa, registro das formas de pagamento e conferência dos valores.",
    status: "pronto",
  },
  {
    title: "Estoque",
    text: "Cadastro de itens, movimentações e aviso de quantidade baixa.",
    status: "pronto",
  },
  {
    title: "Relatórios do período",
    text: "Totais de vendas, pedidos e formas de pagamento a partir dos registros do próprio sistema.",
    status: "pronto",
  },
  {
    title: "Controle de acesso por unidade",
    text: "Login, perfis de usuário e regras que limitam cada conta aos dados da sua unidade.",
    status: "pronto",
  },
  {
    title: "Pedido pela mesa via QR Code",
    text: "Endereço público por mesa, com identificador que pode ser revogado. Em validação de uso real.",
    status: "teste",
  },
  {
    title: "Acompanhamento do pedido pelo cliente",
    text: "Página pública de status por identificador do pedido. Em validação em diferentes aparelhos.",
    status: "teste",
  },
  {
    title: "Pagamento por Pix e cartão",
    text: "Geração de cobrança Pix e integração de pagamento com conferência do recebimento. Ainda em teste, sem operação comercial.",
    status: "teste",
  },
  {
    title: "Atendimento por WhatsApp",
    text: "Integração com provedor externo de mensagens e atendimento automatizado. Apresentou falhas e está em correção — não deve ser considerada operacional.",
    status: "teste",
  },
  {
    title: "Impressão térmica de pedidos",
    text: "Envio automático do pedido para impressora térmica. Depende de equipamento e ainda não foi validado em ambiente real.",
    status: "teste",
  },
  {
    title: "Aplicativo instalável",
    text: "Instalação a partir do navegador, com uso parcial fora de conexão.",
    status: "teste",
  },
  {
    title: "Recursos com inteligência artificial",
    text: "Apoio a textos, imagens e análise de registros. Em fase experimental, sem avaliação de qualidade concluída.",
    status: "futuro",
  },
  {
    title: "Estudo com usuários reais",
    text: "Aplicação do sistema em um restaurante, com coleta de dados de uso e retorno da equipe. Ainda não realizado.",
    status: "futuro",
  },
];

export function FeatureStatusSection() {
  return (
    <section id="funcionalidades" className="py-20 border-t border-border/50 bg-card/20">
      <div className="container mx-auto px-4">
        <div className="max-w-3xl mb-8">
          <h2 className="text-2xl md:text-4xl font-bold mb-4">Funcionalidades demonstráveis</h2>
          <p className="text-muted-foreground leading-relaxed">
            A lista abaixo separa o que já está funcionando no sistema, o que ainda está sendo
            testado e o que é apenas proposta de continuidade.
          </p>
        </div>

        <div className="flex flex-wrap gap-3 mb-8">
          {(Object.keys(STATUS_META) as Status[]).map((s) => {
            const meta = STATUS_META[s];
            return (
              <span
                key={s}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium",
                  meta.className
                )}
              >
                <meta.icon className="w-3.5 h-3.5" />
                {meta.label}
              </span>
            );
          })}
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {ITEMS.map((item) => {
            const meta = STATUS_META[item.status];
            return (
              <article
                key={item.title}
                className="rounded-2xl border border-border/60 bg-card/60 p-5 flex flex-col gap-3"
              >
                <span
                  className={cn(
                    "inline-flex w-fit items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium",
                    meta.className
                  )}
                >
                  <meta.icon className="w-3 h-3" />
                  {meta.label}
                </span>
                <h3 className="font-semibold leading-snug">{item.title}</h3>
                <p className="text-sm text-muted-foreground leading-relaxed">{item.text}</p>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
