// Disponibilidade real dos recursos que dependem de segredos externos.
// Fase 1 (26/12/2026): Stripe, Evolution/WhatsApp, OpenAI e ElevenLabs
// ainda NÃO estão configurados em produção. Enquanto isso, a interface
// não pode prometer esses recursos como operacionais nem aceitar
// contratação pública (o checkout cobraria priceIds antigos).
// Ao fechar cada integração (Fase 2), vire a chave correspondente e
// reaudite os textos que dependem dela.
export const FEATURE_AVAILABILITY = {
  /** Contratação pública de assinatura (Asaas: Pix, Cartão e Boleto, 30 dias grátis). */
  subscriptionCheckout: true,
  /** WhatsApp com IA (Evolution + OpenAI). */
  whatsappAi: true,
  /** Marketing com IA / voz (OpenAI + ElevenLabs). */
  marketingAi: true,
  /** Plano Enterprise comercializável (consenso da equipe: ainda não). */
  enterprisePlan: false,
  /** Pagamento online de mesa (Stripe). Decisão Ricardo 26/12/2026: desativado até existir repasse por restaurante (Split/Connect). Cliente paga no caixa/balcão. */
  tableOnlinePayment: false,
} as const;
