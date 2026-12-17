import {
  ClipboardList,
  ChefHat,
  CreditCard,
  BarChart3,
  Building2,
  UtensilsCrossed,
  Rocket,
  CheckCircle2,
} from "lucide-react";

const FLOW = [
  {
    icon: ClipboardList,
    title: "O pedido entra",
    description:
      "Mesa, balcão, delivery ou WhatsApp: o pedido é registrado uma única vez e cai direto na fila da cozinha.",
  },
  {
    icon: ChefHat,
    title: "A cozinha prepara",
    description:
      "No KDS, a equipe acompanha cada pedido por etapa e marca quando fica pronto — sem papel perdido no caminho.",
  },
  {
    icon: CreditCard,
    title: "A conta fecha no caixa",
    description:
      "A conta da mesa ou do balcão é conferida e recebida em dinheiro, cartão ou Pix, com registro no caixa do dia.",
  },
  {
    icon: BarChart3,
    title: "Você enxerga o dia",
    description:
      "Dashboard e relatórios mostram faturamento, pedidos e formas de pagamento a partir dos registros do sistema.",
  },
];

const START_STEPS = [
  {
    number: "01",
    icon: Building2,
    title: "Crie sua conta e sua unidade",
    description:
      "Cadastro direto no navegador, sem instalação. Configure logo, endereço e horários do seu restaurante.",
    features: ["Cadastro rápido", "Sem instalação", "Funciona em qualquer aparelho com navegador"],
  },
  {
    number: "02",
    icon: UtensilsCrossed,
    title: "Cadastre cardápio e mesas",
    description:
      "Monte categorias, produtos, preços e variações, e organize as mesas do salão do seu jeito.",
    features: ["Categorias e opcionais", "Fotos dos produtos", "Mesas e comandas"],
  },
  {
    number: "03",
    icon: Rocket,
    title: "Comece a operar",
    description:
      "Abra o caixa, receba pedidos e acompanhe tudo em tempo real no painel — do primeiro atendimento ao fechamento.",
    features: ["Pedidos em tempo real", "KDS para a cozinha", "Fechamento de caixa"],
  },
];

export function HowItWorks() {
  return (
    <section id="how-it-works" className="py-24 relative overflow-hidden">
      <div className="absolute inset-0 -z-10">
        <div className="absolute inset-0 bg-gradient-to-b from-background to-primary/5" />
      </div>

      <div className="container mx-auto px-4">
        <div className="text-center max-w-3xl mx-auto mb-16">
          <h2 className="text-3xl md:text-4xl lg:text-5xl font-bold mb-4">
            Como funciona{" "}
            <span className="bg-gradient-to-r from-primary to-primary/70 bg-clip-text text-transparent">
              na operação
            </span>
          </h2>
          <p className="text-lg text-muted-foreground">
            Um atendimento inteiro percorre o sistema sem ser digitado duas vezes.
          </p>
        </div>

        {/* Operational flow */}
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6 max-w-6xl mx-auto mb-24">
          {FLOW.map((step, index) => (
            <div key={step.title} className="relative">
              {index < FLOW.length - 1 && (
                <div className="hidden lg:block absolute top-7 left-[calc(50%+2rem)] right-[calc(-50%+2rem)] h-px bg-gradient-to-r from-primary/40 to-primary/10" />
              )}
              <div className="text-center px-2">
                <div className="relative inline-flex mb-4">
                  <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-primary to-primary/80 flex items-center justify-center shadow-lg">
                    <step.icon className="w-7 h-7 text-primary-foreground" />
                  </div>
                  <div className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-background border-2 border-primary flex items-center justify-center text-[11px] font-bold">
                    {index + 1}
                  </div>
                </div>
                <h3 className="text-lg font-semibold mb-2">{step.title}</h3>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  {step.description}
                </p>
              </div>
            </div>
          ))}
        </div>

        {/* Getting started */}
        <div className="text-center max-w-3xl mx-auto mb-12">
          <h3 className="text-2xl md:text-3xl font-bold mb-3">
            E para começar, são 3 passos
          </h3>
          <p className="text-muted-foreground">
            Você mesmo configura, no seu ritmo — e pode testar grátis por 14 dias
            antes de decidir.
          </p>
        </div>

        <div className="grid md:grid-cols-3 gap-6 max-w-6xl mx-auto">
          {START_STEPS.map((step) => (
            <div
              key={step.number}
              className="p-6 rounded-2xl border border-border/50 bg-card/50 backdrop-blur-sm hover:border-primary/30 hover:shadow-lg hover:shadow-primary/5 transition-all duration-300"
            >
              <div className="flex items-center justify-between mb-4">
                <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center">
                  <step.icon className="w-6 h-6 text-primary" />
                </div>
                <span className="text-xs font-bold text-primary px-2 py-1 rounded bg-primary/10">
                  PASSO {step.number}
                </span>
              </div>
              <h4 className="text-xl font-bold mb-3">{step.title}</h4>
              <p className="text-muted-foreground text-sm mb-4 leading-relaxed">
                {step.description}
              </p>
              <div className="flex flex-wrap gap-2">
                {step.features.map((feature) => (
                  <span
                    key={feature}
                    className="inline-flex items-center gap-1.5 text-sm text-muted-foreground"
                  >
                    <CheckCircle2 className="w-4 h-4 text-primary" />
                    {feature}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
