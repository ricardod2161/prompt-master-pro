import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Link } from "react-router-dom";

export default function Terms() {
  return (
    <div className="min-h-screen bg-background">
      <div className="container max-w-4xl mx-auto py-8 px-4">
        <div className="mb-8">
          <Button variant="ghost" asChild>
            <Link to="/">
              <ArrowLeft className="h-4 w-4 mr-2" />
              Voltar
            </Link>
          </Button>
        </div>

        <article className="prose prose-invert max-w-none">
          <h1>Termos de Uso</h1>
          <p className="text-muted-foreground">Última atualização: 26/12/2026</p>

          <p>
            O RestaurantOS é operado por <strong>Paulo Ricardo Dantas de Lima</strong>,
            pessoa física, com sede em Alexandria/RN, Brasil ("nós", "operador").
            Endereço: Rua Antônio Caetano, nº 215, Alexandria/RN.
            Contato: ricardodelima1988@gmail.com.
          </p>

          <h2>1. Aceitação dos Termos</h2>
          <p>
            Ao acessar e usar o RestaurantOS, você concorda com estes Termos de Uso. 
            Se não concordar, não utilize nossos serviços.
          </p>

          <h2>2. Descrição do Serviço</h2>
          <p>
            O RestaurantOS é uma plataforma de gestão para restaurantes que oferece:
          </p>
          <ul>
            <li>Ponto de Venda (PDV) para registro de vendas</li>
            <li>Sistema de Display de Cozinha (KDS)</li>
            <li>Cardápio digital com QR Code</li>
            <li>Gestão de delivery e entregadores</li>
            <li>Controle de estoque e financeiro</li>
            <li>Integração com WhatsApp para pedidos e notificações (em ativação — ainda não operacional)</li>
            <li>Relatórios e analytics</li>
          </ul>

          <h2>3. Cadastro e Conta</h2>
          <p>Para usar o RestaurantOS, você deve:</p>
          <ul>
            <li>Fornecer informações verdadeiras e completas</li>
            <li>Manter suas credenciais de acesso em sigilo</li>
            <li>Ser responsável por todas as atividades em sua conta</li>
            <li>Notificar imediatamente sobre uso não autorizado</li>
          </ul>

          <h2>4. Planos e Pagamentos</h2>
          <p>
            Oferecemos diferentes planos de assinatura:
          </p>
          <ul>
            <li><strong>Starter (R$ 99/mês):</strong> mesas, comandas e QR na mesa, PDV, caixa e KDS (cozinha), Cardápio Digital, estoque básico, 1 unidade, implantação guiada passo a passo e suporte 24h com primeira resposta imediata + atendimento humano em horário comercial</li>
            <li><strong>Pro (R$ 199/mês):</strong> tudo do Starter, mais delivery próprio, WhatsApp com IA (pedido e atendimento), relatórios avançados, estoque com ficha técnica, 1 unidade, implantação assistida e suporte 24h com primeira resposta imediata + atendimento humano em horário comercial</li>
            <li><strong>Enterprise (R$ 399/mês):</strong> tudo do Pro, até 5 unidades (unidade extra: +R$ 79/mês), relatórios consolidados das unidades, implantação assistida em todas as unidades e suporte 24h com prioridade na fila + atendimento humano em horário comercial</li>
          </ul>
          <p>
            Todos os planos começam com um período de teste gratuito de 30 dias, sem
            necessidade de cartão de crédito. Pagamentos são processados via Asaas
            (Pix, Cartão de Crédito ou Boleto).
            A cobrança é mensal e renovada automaticamente. Você pode cancelar a
            qualquer momento, sem multa, mantendo o acesso até o fim do período já pago.
          </p>

          <p>
            <strong>Estado atual da contratação:</strong> a contratação online de
            assinaturas está em breve e o plano Enterprise ainda não é
            comercializado. Recursos marcados como "em breve" (incluindo o
            WhatsApp com IA) não fazem parte do serviço contratado até serem
            liberados no painel.
          </p>
          <p>
            <strong>Nota fiscal:</strong> o RestaurantOS não emite NFC-e nem
            qualquer documento fiscal. A emissão fiscal das vendas é
            responsabilidade do estabelecimento, com o sistema e o contador
            que ele escolher.
          </p>
          <p>
            <strong>WhatsApp:</strong> quando liberada, a integração poderá usar
            sessão não oficial (Evolution API). Existe risco de restrição ou
            banimento do número pela Meta; recomendamos número dedicado ao
            restaurante e ciência desse risco antes da ativação.
          </p>

          <h2>5. Uso Aceitável</h2>
          <p>Você concorda em NÃO:</p>
          <ul>
            <li>Violar leis ou regulamentos aplicáveis</li>
            <li>Tentar acessar dados de outros usuários</li>
            <li>Interferir na segurança ou funcionamento do sistema</li>
            <li>Usar o serviço para fins ilegais ou fraudulentos</li>
            <li>Revender ou sublicenciar o acesso ao sistema</li>
            <li>Fazer engenharia reversa do software</li>
          </ul>

          <h2>6. Propriedade Intelectual</h2>
          <p>
            Todo o conteúdo do RestaurantOS, incluindo código, design, marcas e logotipos,
            é de propriedade exclusiva do operador. Os dados inseridos por você permanecem
            de sua propriedade.
          </p>

          <h2>7. Disponibilidade do Serviço</h2>
          <p>
            Nos esforçamos para manter o serviço disponível 24/7, mas não garantimos 
            disponibilidade ininterrupta. Manutenções programadas serão comunicadas com antecedência.
          </p>

          <h2>8. Limitação de Responsabilidade</h2>
          <p>
            O RestaurantOS é fornecido "como está". Não nos responsabilizamos por:
          </p>
          <ul>
            <li>Perdas decorrentes de indisponibilidade temporária</li>
            <li>Erros em cálculos fiscais (consulte seu contador)</li>
            <li>Problemas causados por integrações de terceiros</li>
            <li>Perda de dados por falhas fora de nosso controle</li>
          </ul>

          <h2>9. Cancelamento</h2>
          <p>
            Você pode cancelar sua assinatura a qualquer momento. Após o cancelamento:
          </p>
          <ul>
            <li>O acesso continua até o fim do período pago</li>
            <li>Seus dados serão mantidos por 30 dias após o fim do acesso</li>
            <li>Você pode solicitar a exportação dos seus dados (pedidos, clientes, produtos e financeiro) em formato legível por máquina, pelo e-mail de contato, antes ou durante esse prazo</li>
            <li>Encerrado o prazo, os dados são excluídos, salvo os que a lei obriga a guardar (ex.: registros fiscais e de pagamento)</li>
            <li>Não há reembolso proporcional</li>
          </ul>

          <h2>10. Modificações nos Termos</h2>
          <p>
            Podemos modificar estes termos a qualquer momento. Mudanças significativas 
            serão comunicadas por e-mail com 30 dias de antecedência.
          </p>

          <h2>11. Lei Aplicável</h2>
          <p>
            Estes termos são regidos pelas leis do Brasil. Qualquer disputa será
            resolvida no foro da comarca de Alexandria/RN.
          </p>

          <h2>12. Contato</h2>
          <p>
            Para dúvidas sobre estes termos:
          </p>
          <ul>
            <li>E-mail: ricardodelima1988@gmail.com</li>
            <li>Através do sistema: Configurações → Suporte</li>
          </ul>

          <div className="mt-12 p-4 bg-muted rounded-lg">
            <p className="text-sm text-muted-foreground">
              Ao utilizar o RestaurantOS, você também concorda com nossa{" "}
              <Link to="/privacy" className="text-primary hover:underline">Política de Privacidade</Link>.
            </p>
          </div>
        </article>
      </div>
    </div>
  );
}
