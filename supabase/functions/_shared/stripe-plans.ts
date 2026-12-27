// Fonte única dos priceIds no servidor (Fase 2, 26/12/2026).
// priceId NÃO é segredo. Em produção/teste, defina os envs abaixo com os
// preços criados no Stripe (teste primeiro); sem env, cai nos priceIds
// antigos só para não quebrar leitura — contratação pública segue
// bloqueada na interface até o billing fechar e ser reauditar.
// Valores: Starter R$ 99, Pro R$ 199, Enterprise R$ 399, unidade extra R$ 79.
export type Tier = "starter" | "pro" | "enterprise";

export function tierPriceIds(): Record<Tier, string> {
  return {
    starter: Deno.env.get("STRIPE_PRICE_STARTER") ?? "price_1SwvpCKBKtRrb6BSnwobSyQd",
    pro: Deno.env.get("STRIPE_PRICE_PRO") ?? "price_1SwvqQKBKtRrb6BSLNrUrF2y",
    enterprise: Deno.env.get("STRIPE_PRICE_ENTERPRISE") ?? "price_1SwvqoKBKtRrb6BSPU4IcDyP",
  };
}

export function extraUnitPriceId(): string | null {
  return Deno.env.get("STRIPE_PRICE_EXTRA_UNIT") ?? null;
}

export function tierFromPriceId(priceId: string | null | undefined): Tier | null {
  if (!priceId) return null;
  const ids = tierPriceIds();
  for (const [tier, id] of Object.entries(ids)) {
    if (id === priceId) return tier as Tier;
  }
  return null;
}

export function isKnownPriceId(priceId: string): boolean {
  return Object.values(tierPriceIds()).includes(priceId) || priceId === extraUnitPriceId();
}
