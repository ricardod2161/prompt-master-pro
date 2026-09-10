import {
  UtensilsCrossed,
  ClipboardList,
  ChefHat,
  LayoutGrid,
  Wallet,
  Boxes,
  BarChart3,
  ShieldCheck,
  MessageCircle,
  QrCode,
  Search,
  Printer,
  CreditCard,
  Smartphone,
} from "lucide-react";

const CORE = [
  {
    icon: UtensilsCrossed,
    title: "Cardápio digital",
    text: "Cadastro de categorias, produtos, preços e variações, usado tanto no atendimento quanto na consulta do cliente.",
  },
  {
    icon: ClipboardList,
    title: "Registro de pedidos",
    text: "Lançamento de pedidos de balcão, mesa, entrega e WhatsApp, com itens, observações e histórico por pedido.",
  },
  {
    icon: ChefHat,
    title: "Tela da cozinha (KDS)",
    text: "Pedidos separados por etapa de preparo, com mudança de status e aviso sonoro na chegada de novos pedidos.",
  },
  {
    icon: LayoutGrid,
    title: "Mesas e contas",
    text: "Controle de ocupação, sessão de atendimento por mesa e bloqueio da liberação enquanto houver conta em aberto.",
  },
  {
    icon: Wallet,
    title: "Caixa",
    text: "Abertura e fechamento de caixa, registro das formas de pagamento recebidas e conferência dos valores.",
  },
  {
    icon: Boxes,
    title: "Estoque",
    text: "Cadastro de itens, registro de movimentações e aviso quando a quantidade fica abaixo do mínimo.",
  },
  {
    icon: BarChart3,
    title: "Relatórios do período",
    text: "Totais de vendas, pedidos e formas de pagamento calculados a partir dos registros do próprio sistema.",
  },
  {
    icon: ShieldCheck,
    title: "Acesso por unidade",
    text: "Login, perfis de usuário e regras que limitam cada conta aos dados da unidade a que pertence.",
  },
  {
    icon: MessageCircle,
    title: "Atendimento por WhatsApp",
    text: "Conexão ativa com o provedor de mensagens: as conversas chegam ao sistema, ficam registradas por unidade e o pedido feito pela conversa entra na mesma fila dos demais.",
  },
];

const IN_VALIDATION = [
  {
    icon: QrCode,
    title: "Pedido pela mesa via QR Code",
    text: "Cada mesa tem um endereço público com identificador próprio, que pode ser revogado. Em validação de uso com clientes.",
  },
  {
    icon: Search,
    title: "Acompanhamento do pedido pelo cliente",
    text: "Página pública de status por identificador do pedido, já em uso em celular. Segue em verificação em diferentes aparelhos e navegadores.",
  },
  {
    icon: CreditCard,
    title: "Pagamentos: registro e cobrança",
    text: "O registro do recebimento (dinheiro, cartão ou Pix) faz parte da operação normal. A cobrança eletrônica gera o código Pix e o link de cartão, mas a baixa depende de conferência do operador — não há confirmação automática em produção.",
  },
  {
    icon: Printer,
    title: "Impressão térmica de pedidos",
    text: "Envio do pedido para impressora térmica. Depende do equipamento instalado no restaurante e ainda não foi validado em ambiente real.",
  },
  {
    icon: Smartphone,
    title: "Aplicativo instalável",
    text: "O sistema pode ser instalado a partir do navegador em celular e tablet. O uso sem conexão é parcial: não substitui a operação conectada.",
  },
];

export function FeatureStatusSection() {
  return (
    <section id="funcionalidades" className="py-20 border-t border-border/50 scroll-mt-24">
      <div className="container mx-auto px-4">
        <div className="max-w-3xl mb-10">
          <h2 className="text-2xl md:text-4xl font-bold mb-4">Funcionalidades do sistema</h2>
          <p className="text-muted-foreground leading-relaxed">
            Módulos disponíveis no sistema, com a descrição do que cada um faz na rotina do
            restaurante.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {CORE.map((item) => (
            <article
              key={item.title}
              className="rounded-2xl border border-border/60 bg-card/60 p-5 flex flex-col gap-3 transition-colors hover:border-primary/40"
            >
              <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
                <item.icon className="w-5 h-5" />
              </div>
              <h3 className="font-semibold leading-snug">{item.title}</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">{item.text}</p>
            </article>
          ))}
        </div>

        <div className="mt-14 max-w-3xl">
          <h3 className="text-lg md:text-xl font-semibold mb-2">Recursos em validação</h3>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Recursos já construídos e demonstráveis, cujo comportamento ainda está sendo verificado
            em uso real ou depende de equipamento externo.
          </p>
        </div>

        <div className="mt-6 grid md:grid-cols-2 gap-4">
          {IN_VALIDATION.map((item) => (
            <article
              key={item.title}
              className="rounded-2xl border border-border/50 bg-card/30 p-5 flex gap-4"
            >
              <div className="w-9 h-9 shrink-0 rounded-lg bg-muted text-muted-foreground flex items-center justify-center">
                <item.icon className="w-4 h-4" />
              </div>
              <div>
                <h4 className="font-medium mb-1.5">{item.title}</h4>
                <p className="text-sm text-muted-foreground leading-relaxed">{item.text}</p>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
