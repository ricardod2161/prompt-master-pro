import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";

const FAQ_ITEMS = [
  {
    question: "Preciso instalar algum programa ou comprar equipamento?",
    answer:
      "Não. O RestaurantOS funciona no navegador de computadores, tablets e celulares que você já tem. Impressora térmica é opcional e depende do equipamento instalado no restaurante.",
  },
  {
    question: "Como começo a usar?",
    answer:
      "Você cria sua conta, cadastra sua unidade, o cardápio e as mesas, e já pode operar. O teste é grátis por 14 dias, sem cartão de crédito, e o cadastro inicial é feito por você, direto no sistema.",
  },
  {
    question: "O pedido pelo QR Code da mesa já está pronto?",
    answer:
      "O módulo está construído — cada mesa tem seu endereço próprio e o cardápio digital já pode ser consultado pelo celular. A ativação final do pedido direto pelo QR Code depende da publicação das funções de servidor no banco novo, que está em andamento. Na demonstração, mostramos o estado real de cada recurso, sem prometer o que ainda não está no ar.",
  },
  {
    question: "O estoque baixa automaticamente a cada venda?",
    answer:
      "Ainda não. Hoje o estoque é controlado por registros de entrada e saída, com alerta de quantidade mínima. A baixa automática na venda, consumindo a ficha técnica dos produtos, está no roteiro de evolução do sistema — preferimos dizer isso com clareza a prometer um recurso que ainda não entregamos.",
  },
  {
    question: "Como funciona o WhatsApp no sistema?",
    answer:
      "Nos planos Pro e Enterprise, o WhatsApp do restaurante é conectado ao sistema (via Evolution API): as conversas ficam registradas por unidade e o pedido feito pela conversa entra na mesma fila dos demais canais.",
  },
  {
    question: "Posso cancelar a qualquer momento?",
    answer:
      "Sim. Não há fidelidade nem multa de cancelamento: você cancela quando quiser e mantém o acesso até o fim do período já pago.",
  },
  {
    question: "Meus dados estão seguros?",
    answer:
      "Cada restaurante é uma unidade separada e cada usuário só acessa os dados da própria unidade, com login individual. Os dados ficam em infraestrutura de nuvem, com criptografia em trânsito e backups automáticos.",
  },
  {
    question: "Vocês oferecem suporte?",
    answer:
      "Sim, suporte em português. O plano Starter inclui suporte por e-mail; os planos Pro e Enterprise têm suporte prioritário, e o Enterprise inclui treinamento personalizado.",
  },
  {
    question: "Os preços desta página são os finais?",
    answer:
      "Os valores exibidos são os que estão vigentes hoje no sistema. Uma nova tabela está em avaliação e, se for aprovada, os valores serão atualizados nesta página e avisados aos clientes antes de qualquer mudança na cobrança.",
  },
];

export function FAQSection() {
  return (
    <section id="faq" className="py-24 relative overflow-hidden">
      <div className="absolute inset-0 -z-10">
        <div className="absolute inset-0 bg-gradient-to-b from-background to-primary/5" />
      </div>

      <div className="container mx-auto px-4">
        <div className="text-center max-w-3xl mx-auto mb-16">
          <h2 className="text-3xl md:text-4xl lg:text-5xl font-bold mb-4">
            Perguntas{" "}
            <span className="bg-gradient-to-r from-primary to-primary/70 bg-clip-text text-transparent">
              Frequentes
            </span>
          </h2>
          <p className="text-lg text-muted-foreground">
            Respostas diretas — inclusive sobre o que ainda está em evolução.
            Não encontrou sua pergunta? Peça uma demonstração e pergunte ao vivo.
          </p>
        </div>

        <div className="max-w-3xl mx-auto">
          <Accordion type="single" collapsible className="space-y-4">
            {FAQ_ITEMS.map((item, index) => (
              <AccordionItem
                key={index}
                value={`item-${index}`}
                className="rounded-xl border border-border/50 bg-card/50 backdrop-blur-sm px-6 data-[state=open]:border-primary/30"
              >
                <AccordionTrigger className="text-left hover:no-underline py-4">
                  <span className="font-semibold">{item.question}</span>
                </AccordionTrigger>
                <AccordionContent className="text-muted-foreground pb-4">
                  {item.answer}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </div>
    </section>
  );
}
