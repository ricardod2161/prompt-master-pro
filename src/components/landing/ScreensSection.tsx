import pdv from "@/assets/tela-pdv.jpg";
import cozinha from "@/assets/tela-cozinha.jpg";
import mesas from "@/assets/tela-mesas.jpg";

const SCREENS = [
  {
    src: pdv,
    alt: "Tela do RestaurantOS: registro de pedidos",
    title: "Registro de pedidos",
    description:
      "Lançamento com busca de produtos, categorias e tipo de atendimento: balcão, mesa, entrega ou WhatsApp.",
  },
  {
    src: cozinha,
    alt: "Tela do RestaurantOS: tela da cozinha",
    title: "Tela da cozinha",
    description:
      "Pedidos por etapa — pendente, em preparo e pronto — com aviso sonoro na chegada de pedidos novos.",
  },
  {
    src: mesas,
    alt: "Tela do RestaurantOS: mesas e contas",
    title: "Mesas e contas",
    description:
      "Situação de cada mesa, tempo de ocupação e valor em aberto, com liberação só quando a conta está quitada.",
  },
];

export function ScreensSection() {
  return (
    <section id="screens" className="py-24 relative overflow-hidden">
      <div className="container mx-auto px-4">
        <div className="text-center max-w-3xl mx-auto mb-16">
          <h2 className="text-3xl md:text-4xl lg:text-5xl font-bold mb-4">
            O sistema{" "}
            <span className="bg-gradient-to-r from-primary to-primary/70 bg-clip-text text-transparent">
              na prática
            </span>
          </h2>
          <p className="text-lg text-muted-foreground">
            Capturas reais do RestaurantOS em funcionamento, feitas em ambiente
            de demonstração — sem dados de clientes reais.
          </p>
        </div>

        <div className="grid md:grid-cols-3 gap-6 max-w-6xl mx-auto">
          {SCREENS.map((screen) => (
            <figure
              key={screen.title}
              className="rounded-2xl border border-border/50 bg-card/50 overflow-hidden hover:border-primary/30 hover:shadow-lg hover:shadow-primary/5 transition-all duration-300"
            >
              <img
                src={screen.src}
                alt={screen.alt}
                className="w-full h-auto block"
                loading="lazy"
              />
              <figcaption className="p-5">
                <h3 className="font-semibold mb-1.5">{screen.title}</h3>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  {screen.description}
                </p>
              </figcaption>
            </figure>
          ))}
        </div>
      </div>
    </section>
  );
}
