import pdv from "@/assets/tela-pdv.jpg";
import cozinha from "@/assets/tela-cozinha.jpg";
import mesas from "@/assets/tela-mesas.jpg";

const SHOTS = [
  {
    src: pdv,
    title: "Registro de pedidos",
    text: "Tela de lançamento com busca de produtos, categorias e escolha do tipo de atendimento: balcão, mesa, entrega ou WhatsApp.",
  },
  {
    src: cozinha,
    title: "Tela da cozinha",
    text: "Pedidos organizados por etapa — pendente, em preparo e pronto — com aviso sonoro na chegada de novos pedidos.",
  },
  {
    src: mesas,
    title: "Mesas e contas",
    text: "Situação de cada mesa, tempo de ocupação e valor em aberto, com liberação apenas quando a conta está quitada.",
  },
];

export function SystemShowcaseSection() {
  return (
    <section id="na-pratica" className="py-20 border-t border-border/50 bg-card/20 scroll-mt-24">
      <div className="container mx-auto px-4">
        <div className="max-w-3xl mb-10">
          <h2 className="text-2xl md:text-4xl font-bold mb-4">O sistema na prática</h2>
          <p className="text-muted-foreground leading-relaxed">
            As imagens abaixo são capturas reais do sistema em funcionamento, feitas em um
            ambiente de demonstração. Nomes, telefones e dados de clientes reais não são exibidos.
          </p>
        </div>

        <div className="grid lg:grid-cols-3 gap-6">
          {SHOTS.map((s) => (
            <figure
              key={s.title}
              className="rounded-2xl border border-border/60 bg-card/60 overflow-hidden flex flex-col"
            >
              <img
                src={s.src}
                alt={`Tela do RestaurantOS: ${s.title}`}
                className="w-full aspect-[16/9] object-cover object-left-top border-b border-border/60"
                loading="lazy"
              />
              <figcaption className="p-5">
                <h3 className="font-semibold mb-2">{s.title}</h3>
                <p className="text-sm text-muted-foreground leading-relaxed">{s.text}</p>
              </figcaption>
            </figure>
          ))}
        </div>
      </div>
    </section>
  );
}
