export type SubscriptionTier = 'starter' | 'pro' | 'enterprise';

export interface TierConfig {
  name: string;
  productId: string;
  priceId: string;
  price: number;
  popular?: boolean;
  features: string[];
  limits: {
    units: number;
    delivery: boolean;
    whatsapp: boolean;
    advancedReports: boolean;
    api: boolean;
  };
}

export const SUBSCRIPTION_TIERS: Record<SubscriptionTier, TierConfig> = {
  starter: {
    name: "Starter",
    productId: "prod_TulLmt1sNhS2L2",
    priceId: "price_1SwvpCKBKtRrb6BSnwobSyQd",
    price: 99,
    features: [
      "Mesas, comandas e QR na mesa",
      "PDV, caixa e KDS (cozinha)",
      "Cardápio Digital",
      "Estoque básico",
      "1 unidade",
      "Implantação guiada passo a passo",
      "Suporte 24h com primeira resposta imediata + atendimento humano em horário comercial"
    ],
    limits: { 
      units: 1, 
      delivery: false, 
      whatsapp: false,
      advancedReports: false,
      api: false
    }
  },
  pro: {
    name: "Pro",
    productId: "prod_TulNDUheGUqxbB",
    priceId: "price_1SwvqQKBKtRrb6BSLNrUrF2y",
    price: 199,
    popular: true,
    features: [
      "Tudo do Starter",
      "Delivery próprio",
      "WhatsApp com IA (pedido e atendimento) — em breve",
      "Relatórios avançados",
      "Estoque com ficha técnica",
      "1 unidade",
      "Implantação assistida (cardápio e mesas cadastrados juntos)",
      "Suporte 24h com primeira resposta imediata + atendimento humano em horário comercial"
    ],
    limits: { 
      units: 1, 
      delivery: true, 
      whatsapp: true,
      advancedReports: true,
      api: false
    }
  },
  enterprise: {
    name: "Enterprise",
    productId: "prod_TulNrqfw5s4Hp9",
    priceId: "price_1SwvqoKBKtRrb6BSPU4IcDyP",
    price: 399,
    features: [
      "Tudo do Pro",
      "Até 5 unidades (unidade extra: +R$ 79/mês)",
      "Relatórios consolidados das unidades",
      "Implantação assistida em todas as unidades",
      "Suporte 24h com prioridade na fila + atendimento humano em horário comercial"
    ],
    limits: { 
      units: 5, 
      delivery: true, 
      whatsapp: true,
      advancedReports: true,
      api: false
    }
  }
};

export function getTierByProductId(productId: string): SubscriptionTier | null {
  for (const [tier, config] of Object.entries(SUBSCRIPTION_TIERS)) {
    if (config.productId === productId) {
      return tier as SubscriptionTier;
    }
  }
  return null;
}

export function getTierConfig(tier: SubscriptionTier): TierConfig {
  return SUBSCRIPTION_TIERS[tier];
}

export function canAccessFeature(
  currentTier: SubscriptionTier | null, 
  requiredTier: SubscriptionTier
): boolean {
  if (!currentTier) return false;
  
  const tierOrder: SubscriptionTier[] = ['starter', 'pro', 'enterprise'];
  const currentIndex = tierOrder.indexOf(currentTier);
  const requiredIndex = tierOrder.indexOf(requiredTier);
  
  return currentIndex >= requiredIndex;
}
