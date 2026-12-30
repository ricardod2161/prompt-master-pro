import { describe, it, expect } from "vitest";
import { newSubscriptionTerms, reconciledStatus, paymentMatchesPlan } from "../../supabase/functions/_shared/asaas-billing";

const now = Date.parse("2026-12-30T12:00:00Z");
const old = "2026-01-01T00:00:00Z";

describe("cobrança Asaas", () => {
  it("conta antiga que reassina não ganha novo teste", () => {
    const t = newSubscriptionTerms({ accountCreatedAt: old, plan: { status: "canceled", current_period_end: "2026-06-01T00:00:00Z" }, now });
    expect(t).toEqual({ status: "incomplete", nextDueDate: "2026-12-30", periodEnd: null });
  });
  it("conta nova cobra só ao fim do teste da conta", () => {
    const t = newSubscriptionTerms({ accountCreatedAt: "2026-12-20T00:00:00Z", plan: null, now });
    expect(t.status).toBe("trialing");
    expect(t.nextDueDate).toBe("2027-01-19");
  });
  it("preserva período já pago", () => {
    const t = newSubscriptionTerms({ accountCreatedAt: old, plan: { status: "canceled", current_period_end: "2027-01-15T23:59:59Z" }, now });
    expect(t.nextDueDate).toBe("2027-01-15");
  });
  it("fatura vencida vence qualquer pagamento antigo", () => {
    expect(reconciledStatus([{ status: "RECEIVED" }, { status: "OVERDUE" }])).toBe("past_due");
    expect(reconciledStatus([{ status: "PENDING" }])).toBeNull();
  });
  it("aceita juros usando originalValue", () => {
    expect(paymentMatchesPlan({ value: 101.5, originalValue: 99 }, 99)).toBe(true);
    expect(paymentMatchesPlan({ value: 1 }, 99)).toBe(false);
  });
});
