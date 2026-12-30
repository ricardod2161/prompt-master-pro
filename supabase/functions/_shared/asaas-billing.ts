// Regras puras de cobrança (sem dependências de Deno), testadas em src/test.
export const ACCOUNT_TRIAL_DAYS = 30;
const PAID = ["CONFIRMED", "RECEIVED", "RECEIVED_IN_CASH"];
const CHARGEBACK_OR_DISPUTE = [
  "CHARGEBACK_REQUESTED",
  "CHARGEBACK_DISPUTE",
  "AWAITING_CHARGEBACK_REVERSAL",
  "DUNNING_REQUESTED",
  "OVERDUE",
];
const REFUNDED = ["REFUNDED", "REFUND_REQUESTED", "REFUND_IN_PROGRESS"];
const upper = (v: unknown) => String(v ?? "").toUpperCase();

/** Valida extraUnits como inteiro estrito no intervalo [0, 20]. */
export function parseExtraUnits(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === "") return 0;
  if (typeof raw === "boolean") return null;
  const n = typeof raw === "number" ? raw : typeof raw === "string" && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  if (!Number.isInteger(n) || n < 0 || n > 20) return null;
  return n;
}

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

/**
 * Estorno, chargeback e fatura vencida têm prioridade sobre qualquer pagamento histórico,
 * impedindo que uma cobrança antiga reative assinatura contestada ou estornada.
 */
export function reconciledStatus(payments: Array<{ status?: string }>): "canceled" | "past_due" | "active" | null {
  if (payments.some((p) => REFUNDED.includes(upper(p.status)))) return "canceled";
  if (payments.some((p) => CHARGEBACK_OR_DISPUTE.includes(upper(p.status)))) return "past_due";
  if (payments.some((p) => PAID.includes(upper(p.status)))) return "active";
  return null;
}

/** Juros e multa aumentam `value`; o valor contratado fica em `originalValue`. */
export function paymentMatchesPlan(p: { value?: unknown; originalValue?: unknown }, expected: number): boolean {
  const base = Number(p.originalValue ?? p.value);
  return Number.isFinite(base) && Math.abs(base - expected) <= 0.01;
}
