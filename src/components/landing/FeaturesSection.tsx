import {
  Armchair,
  QrCode,
  Monitor,
  ChefHat,
  Bike,
  CreditCard,
  Package,
  MessageSquare,
  BarChart3,
} from "lucide-react";
import { Card3D } from "@/components/ui/card-3d";
import { cn } from "@/lib/utils";

const FEATURES = [
  {
    icon: Armchair,
    title: "Mesas e comandas",
    description:
      "Mapa de mesas com ocupação em tempo real, sessão de atendimento por mesa e conta que só libera quando está quitada.",
    color: "from-blue-500 to-cyan-500",
  },
  {
    icon: QrCode,
    title: "Cardápio digital e QR Code",
    description:
      "Cardápio cadastrado uma vez, com categorias, preços e variações, acessível pelo celular do cliente pelo QR Code da mesa.",
    color: "from-teal-500 to-emerald-500",
    note: "Pedido pelo QR em ativação final — veja o FAQ",
  },
  {
    icon: Monitor,
    title: "PDV — ponto de venda",
    description:
      "Lançamento rápido de pedidos de balcão, mesa e entrega, com busca de produtos, observações e formas de pagamento.",
    color: "from-green-500 to-emerald-500",
  },
  {
    icon: ChefHat,
    title: "Tela da cozinha (KDS)",
    description:
      "Pedidos organizados por etapa — pendente, em preparo e pronto — com aviso sonoro quando chega pedido novo.",
    color: "from-orange-500 to-red-500",
  },
  {
    icon: Bike,
    title: "Delivery",
    description:
      "Pedidos de entrega na mesma fila dos demais canais, com acompanhamento de status até a saída e a entrega.",
    color: "from-amber-500 to-orange-500",
  },
  {
    icon: CreditCard,
    title: "Caixa",
    description:
      "Abertura e fechamento de caixa, registro de recebimentos em dinheiro, cartão e Pix, sangrias e suprimentos.",
    color: "from-emerald-500 to-green-600",
  },
  {
    icon: Package,
    title: "Controle de estoque",
    description:
      "Cadastro de itens e insumos, registro de entradas e saídas e alerta quando a quantidade fica abaixo do mínimo.",
    color: "from-purple-500 to-violet-500",
    note: "Movimentações registradas no sistema; a baixa automática na venda está no roteiro de evolução",
  },
  {
    icon: MessageSquare,
    title: "WhatsApp integrado",
    description:
      "Conversas do restaurante dentro do sistema, registradas por unidade, com o pedido entrando na mesma fila da cozinha.",
    color: "from-green-400 to-green-600",
    note: "Em ativação — em breve nos planos Pro e Enterprise",
  },
  {
    icon: BarChart3,
    title: "Dashboard e relatórios",
    description:
      "Faturamento, pedidos, ticket médio e vendas por hora calculados dos registros do próprio sistema, por período.",
    color: "from-pink-500 to-rose-500",
  },
];

export function FeaturesSection() {
  return (
    <section id="features" className="py-24 relative overflow-hidden">
      <div className="absolute inset-0 -z-10">
        <div className="absolute inset-0 bg-gradient-to-b from-background via-primary/5 to-background" />
      </div>

      <div className="container mx-auto px-4">
        <div className="text-center max-w-3xl mx-auto mb-16">
          <h2 className="text-3xl md:text-4xl lg:text-5xl font-bold mb-4">
            Os módulos da sua operação,{" "}
            <span className="bg-gradient-to-r from-primary to-primary/70 bg-clip-text text-transparent">
              trabalhando juntos
            </span>
          </h2>
          <p className="text-lg text-muted-foreground">
            Nada de um aplicativo para cada coisa: o pedido que entra no salão,
            no balcão, no delivery ou no WhatsApp cai na mesma cozinha, no mesmo
            caixa e no mesmo relatório.
          </p>
        </div>

        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6 max-w-6xl mx-auto">
          {FEATURES.map((feature, index) => (
            <Card3D
              key={feature.title}
              variant="elevated"
              className="group p-6 relative overflow-hidden"
              style={{ animationDelay: `${index * 100}ms` }}
            >
              <div
                className={cn(
                  "absolute inset-0 opacity-0 group-hover:opacity-10 transition-opacity duration-500",
                  `bg-gradient-to-br ${feature.color}`
                )}
              />
              <div className="relative z-10">
                <div
                  className={cn(
                    "w-12 h-12 rounded-xl flex items-center justify-center mb-4",
                    "bg-gradient-to-br shadow-lg",
                    feature.color
                  )}
                >
                  <feature.icon className="w-6 h-6 text-white" />
                </div>
                <h3 className="text-xl font-semibold mb-2 group-hover:text-primary transition-colors">
                  {feature.title}
                </h3>
                <p className="text-muted-foreground text-sm leading-relaxed">
                  {feature.description}
                </p>
                {feature.note && (
                  <p className="text-xs text-muted-foreground/80 mt-3 border-t border-border/40 pt-3">
                    {feature.note}
                  </p>
                )}
              </div>
            </Card3D>
          ))}
        </div>
      </div>
    </section>
  );
}
