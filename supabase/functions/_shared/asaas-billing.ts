// Regras puras de cobrança (sem dependências de Deno), testadas em src/test.
export const ACCOUNT_TRIAL_DAYS = 30;
const PAID = ["CONFIRMED", "RECEIVED", "RECEIVED_IN_CASH"];
const upper = (v: unknown) => String(v ?? "").toUpperCase();

/** Um único teste por conta: vale o fim do teste da conta ou do período já concedido. */
export function newSubscriptionTerms(input: {
  accountCreatedAt: string;
  plan: { status: string; current_period_end: string | null } | null;
  now?: number;
}) {
  const now = input.now ?? Date.now();
  const trialEnd = new Date(input.accountCreatedAt).getTime() + ACCOUNT_TRIAL_DAYS * 86_400_000;
  const keeps = input.plan && ["active", "trialing", "canceled"].includes(input.plan.status);
  const paidEnd = keeps && input.plan?.current_period_end ? new Date(input.plan.current_period_end).getTime() : 0;
  const end = Math.max(trialEnd || 0, paidEnd || 0);
  if (end > now) {
    const iso = new Date(end).toISOString();
    return { status: "trialing" as const, nextDueDate: iso.slice(0, 10), periodEnd: iso };
  }
  return { status: "incomplete" as const, nextDueDate: new Date(now).toISOString().slice(0, 10), periodEnd: null };
}

/** Fatura vencida tem prioridade sobre qualquer pagamento antigo. */
export function reconciledStatus(payments: Array<{ status?: string }>): "past_due" | "active" | null {
  if (payments.some((p) => upper(p.status) === "OVERDUE")) return "past_due";
  if (payments.some((p) => PAID.includes(upper(p.status)))) return "active";
  return null;
}

/** Juros e multa aumentam `value`; o valor contratado fica em `originalValue`. */
export function paymentMatchesPlan(p: { value?: unknown; originalValue?: unknown }, expected: number): boolean {
  const base = Number(p.originalValue ?? p.value);
  return Number.isFinite(base) && Math.abs(base - expected) <= 0.01;
}
