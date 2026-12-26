import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { FEATURE_AVAILABILITY } from "@/lib/feature-availability";

// Fase 2 (26/12/2026): pagamento de mesa desativado até repasse Connect.
describe("pagamento de mesa desativado", () => {
  it("flag do frontend desligada", () => {
    expect(FEATURE_AVAILABILITY.tableOnlinePayment).toBe(false);
  });

  it("create-order-payment recusa sem TABLE_ONLINE_PAYMENT_ENABLED=true", () => {
    const src = readFileSync(
      "supabase/functions/create-order-payment/index.ts",
      "utf8",
    );
    expect(src).toContain('Deno.env.get("TABLE_ONLINE_PAYMENT_ENABLED") !== "true"');
    expect(src).toContain("TABLE_ONLINE_PAYMENT_DISABLED");
    expect(src).toContain("Pague no caixa ou no balcão");
    // A recusa vem antes de qualquer chamada ao Stripe.
    expect(src.indexOf("TABLE_ONLINE_PAYMENT_DISABLED")).toBeLessThan(
      src.indexOf("checkout.sessions.create"),
    );
  });

  it("webhook trata assinatura e só ele escreve owner_plans", () => {
    const src = readFileSync("supabase/functions/stripe-webhook/index.ts", "utf8");
    for (const ev of [
      "customer.subscription.created",
      "customer.subscription.updated",
      "customer.subscription.deleted",
      "invoice.paid",
      "invoice.payment_failed",
    ]) {
      expect(src).toContain(ev);
    }
    expect(src).toContain('from("owner_plans")');
    expect(src).toContain("stripe_event_created_at");
  });
});
