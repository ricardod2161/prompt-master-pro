import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Link } from "react-router-dom";

export default function Privacy() {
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
          <h1>Política de Privacidade</h1>
          <p className="text-muted-foreground">Última atualização: 26/12/2026</p>

          <p>
            O RestaurantOS é operado por <strong>Paulo Ricardo Dantas de Lima</strong>,
            pessoa física, com sede em Alexandria/RN, Brasil, que atua como controlador
            dos dados pessoais tratados nesta plataforma, nos termos da LGPD.
            Contato: ricardodelima1988@gmail.com.
            Encarregado pelo tratamento de dados (DPO): Paulo Ricardo Dantas de Lima, ricardodelima1988@gmail.com.
            Endereço: Rua Antônio Caetano, nº 215, Alexandria/RN.
          </p>
          <p>
            Em relação aos clientes finais do restaurante (nome, telefone,
            endereço de entrega e conversas), o restaurante é o controlador e o
            RestaurantOS atua como operador, tratando esses dados apenas para
            executar o serviço contratado.
          </p>

          <h2>1. Informações que Coletamos</h2>
          <p>
            O RestaurantOS coleta informações necessárias para fornecer nossos serviços de gestão de restaurantes:
          </p>
          <ul>
            <li><strong>Dados de conta:</strong> nome, e-mail, telefone ao criar uma conta</li>
            <li><strong>Dados do estabelecimento:</strong> nome do restaurante, endereço, CNPJ</li>
            <li><strong>Dados de pedidos:</strong> itens, valores, forma de pagamento</li>
            <li><strong>Dados de clientes:</strong> nome e telefone para delivery e notificações</li>
          </ul>

          <h2>2. Como Usamos suas Informações</h2>
          <p>Utilizamos seus dados para:</p>
          <ul>
            <li>Processar pedidos e pagamentos</li>
            <li>Enviar notificações via WhatsApp sobre status de pedidos</li>
            <li>Gerar relatórios e analytics para seu negócio</li>
            <li>Melhorar nossos serviços e suporte</li>
            <li>Cumprir obrigações legais e fiscais</li>
          </ul>

          <h2>3. Compartilhamento de Dados</h2>
          <p>
            Não vendemos seus dados. Compartilhamos informações apenas com:
          </p>
          <ul>
            <li><strong>Processadores de pagamento:</strong> Asaas (assinaturas via Pix, Cartão de Crédito e Boleto)</li>
            <li><strong>Serviços de mensagem:</strong> WhatsApp/Evolution API para notificações e atendimento (quando ativado)</li>
            <li><strong>Inteligência artificial:</strong> OpenAI (respostas e transcrição) e ElevenLabs (voz), quando os recursos de IA forem ativados — apenas o conteúdo necessário à função é enviado</li>
            <li><strong>Infraestrutura:</strong> Supabase (banco de dados e autenticação) e Vercel (hospedagem do site)</li>
          </ul>

          <p>
            Alguns desses fornecedores processam dados fora do Brasil. Nesses
            casos, a transferência internacional ocorre apenas para executar o
            serviço contratado, nos termos do art. 33 da LGPD.
          </p>
          <p>
            <strong>Bases legais:</strong> execução do contrato (operação do
            sistema e pedidos), cumprimento de obrigação legal (registros
            fiscais e de pagamento) e legítimo interesse (segurança e prevenção
            a fraude). Consentimento é pedido quando a lei exige.
          </p>

          <h2>4. Segurança dos Dados</h2>
          <p>
            Implementamos medidas de segurança incluindo:
          </p>
          <ul>
            <li>Criptografia de dados em trânsito (HTTPS/TLS)</li>
            <li>Políticas de acesso por função (RLS)</li>
            <li>Autenticação segura com verificação de e-mail</li>
            <li>Backups regulares dos dados</li>
          </ul>

          <h2>5. Seus Direitos (LGPD)</h2>
          <p>
            De acordo com a Lei Geral de Proteção de Dados (LGPD), você tem direito a:
          </p>
          <ul>
            <li>Confirmar a existência de tratamento e acessar seus dados pessoais</li>
            <li>Corrigir dados incompletos, inexatos ou desatualizados</li>
            <li>Solicitar anonimização, bloqueio ou eliminação de dados desnecessários ou tratados em desconformidade</li>
            <li>Solicitar a portabilidade/exportação dos dados em formato legível por máquina</li>
            <li>Solicitar a exclusão dos dados tratados com consentimento</li>
            <li>Ser informado sobre com quem compartilhamos seus dados</li>
            <li>Revogar consentimento a qualquer momento</li>
            <li>Peticionar perante a ANPD</li>
          </ul>

          <h2>6. Retenção de Dados</h2>
          <p>
            Mantemos seus dados enquanto sua conta estiver ativa. Após cancelamento:
          </p>
          <ul>
            <li>Dados de conta: excluídos em 30 dias</li>
            <li>Dados fiscais: mantidos por 5 anos (obrigação legal)</li>
            <li>Logs de sistema: mantidos por 90 dias</li>
          </ul>

          <p>
            Para exercer qualquer direito, escreva para o e-mail de contato.
            Respondemos em até 15 dias. A exportação é entregue em formato
            legível por máquina; a exclusão é concluída após o prazo de
            retenção acima, salvo guarda legal obrigatória.
          </p>

          <h2>7. Cookies e Tecnologias</h2>
          <p>
            Utilizamos cookies essenciais para:
          </p>
          <ul>
            <li>Manter sua sessão de login</li>
            <li>Lembrar preferências do sistema</li>
            <li>Garantir segurança da aplicação</li>
          </ul>

          <h2>8. Alterações nesta Política</h2>
          <p>
            Podemos atualizar esta política periodicamente. Notificaremos sobre mudanças significativas 
            por e-mail ou através do sistema.
          </p>

          <h2>9. Contato</h2>
          <p>
            Para exercer seus direitos ou tirar dúvidas sobre privacidade:
          </p>
          <ul>
            <li>E-mail: ricardodelima1988@gmail.com</li>
            <li>Através do sistema: Configurações → Suporte</li>
          </ul>

          <div className="mt-12 p-4 bg-muted rounded-lg">
            <p className="text-sm text-muted-foreground">
              Ao utilizar o RestaurantOS, você concorda com esta Política de Privacidade e 
              nossos <Link to="/terms" className="text-primary hover:underline">Termos de Uso</Link>.
            </p>
          </div>
        </article>
      </div>
    </div>
  );
}
