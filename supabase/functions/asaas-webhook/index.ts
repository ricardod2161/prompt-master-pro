import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { paymentMatchesPlan } from "../_shared/asaas-billing.ts";

const TIER_PRICES: Record<string, number> = { starter: 99, pro: 199 };
const EXTRA_UNIT_PRICE = 79;

function getAsaasBaseUrl(): string {
  return (Deno.env.get("ASAAS_ENVIRONMENT") ?? "sandbox").toLowerCase() === "production"
    ? "https://api.asaas.com/v3"
    : "https://api-sandbox.asaas.com/v3";
}

function parseStrictRef(ref: unknown) {
  if (typeof ref !== "string") return null;
  const m = ref.match(/^([0-9a-f-]{36})\|(starter|pro)\|(\d+)$/i);
  if (!m) return null;
  const extraUnits = Number(m[3]);
  if (!Number.isInteger(extraUnits) || extraUnits < 0 || extraUnits > 20) return null;
  const tier = m[2].toLowerCase();
  return {
    userId: m[1].toLowerCase(),
    tier,
    extraUnits,
    expectedValue: TIER_PRICES[tier] + extraUnits * EXTRA_UNIT_PRICE,
  };
}

function computeNextPeriodEnd(payment: any, subscription: any): string | null {
  const rawNextDue = subscription?.nextDueDate;
  if (typeof rawNextDue === "string" && /^\d{4}-\d{2}-\d{2}/.test(rawNextDue)) {
    return new Date(`${rawNextDue.slice(0, 10)}T23:59:59.000Z`).toISOString();
  }
  const rawDue = payment?.dueDate || payment?.confirmedDate || payment?.paymentDate;
  if (typeof rawDue === "string" && /^\d{4}-\d{2}-\d{2}/.test(rawDue)) {
    const d = new Date(`${rawDue.slice(0, 10)}T23:59:59.000Z`);
    d.setUTCMonth(d.getUTCMonth() + 1);
    return d.toISOString();
  }
  const fallback = new Date();
  fallback.setUTCMonth(fallback.getUTCMonth() + 1);
  return fallback.toISOString();
}

serve(async (req) => {
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "Método não permitido" }), { status: 405 });

  const expectedToken = Deno.env.get("ASAAS_WEBHOOK_TOKEN");
  const asaasKey = Deno.env.get("ASAAS_API_KEY");
  if (!expectedToken || !asaasKey) {
    console.error("[ASAAS-WEBHOOK] Missing ASAAS_WEBHOOK_TOKEN or ASAAS_API_KEY");
    return new Response(JSON.stringify({ error: "Webhook not configured" }), { status: 503 });
  }

  const receivedToken = req.headers.get("asaas-access-token") ?? "";
  if (receivedToken !== expectedToken) {
    console.error("[ASAAS-WEBHOOK] Invalid token");
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
  }

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const baseUrl = getAsaasBaseUrl();
  const asaasHeaders = { access_token: asaasKey, "Content-Type": "application/json" };

  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  try {
    const payload = await req.json().catch(() => null);
    const eventType: string = typeof payload?.event === "string" ? payload.event.trim() : "";
    if (!eventType) return reply({ received: true, ignored: "INVALID_EVENT" });

    const payment = payload?.payment ?? null;
    const subscription = payload?.subscription ?? null;
    const eventId: string = payload?.id || `${eventType}:${payment?.id || subscription?.id || "unknown"}`;

    const subscriptionId: string | null = payment?.subscription ?? subscription?.id ?? null;
    const payloadCustomerId: string | null = payment?.customer ?? subscription?.customer ?? null;

    // Rejeição permanente: registra para conciliação e responde 200.
    // O Asaas pausa a fila após 15 respostas diferentes de 200.
    const reject = async (code: string) => {
      console.error("[ASAAS-WEBHOOK] rejected:", code, eventType, eventId);
      const { error } = await admin.from("asaas_webhook_events").upsert({
        event_id: `rejected:${eventId}`,
        event_type: eventType,
        payment_id: payment?.id ?? null,
        subscription_id: subscriptionId,
        status: `rejected:${code}`,
      }, { onConflict: "event_id", ignoreDuplicates: true });
      return error ? reply({ error: "Ledger write failed" }, 500) : reply({ received: true, ignored: code });
    };

    if (!subscriptionId) return await reject("NO_SUBSCRIPTION");

    const isCancellation = eventType === "SUBSCRIPTION_DELETED" || eventType === "SUBSCRIPTION_INACTIVATED";

    // Verificação autoritativa na API do Asaas no ambiente configurado (Sandbox ou Produção)
    const subRes = await fetch(`${baseUrl}/subscriptions/${encodeURIComponent(subscriptionId)}`, { headers: asaasHeaders });
    let authSub: any = null;
    if (subRes.ok) {
      authSub = await subRes.json().catch(() => null);
      if (!authSub) return reply({ error: "Invalid Asaas response" }, 500);
    } else if (subRes.status === 404 && isCancellation) {
      // Assinatura já removida: cancela usando apenas o vínculo gravado por nós.
      const { data: local, error: localErr } = await admin.from("owner_plans")
        .select("user_id, tier, extra_units, asaas_customer_id")
        .eq("asaas_subscription_id", subscriptionId).maybeSingle();
      if (localErr) return reply({ error: "Database read failed" }, 500);
      if (!local) return await reject("UNKNOWN_SUBSCRIPTION");
      authSub = {
        id: subscriptionId, cycle: "MONTHLY", customer: local.asaas_customer_id,
        externalReference: `${local.user_id}|${local.tier}|${local.extra_units}`,
        value: TIER_PRICES[local.tier] + local.extra_units * EXTRA_UNIT_PRICE,
      };
    } else if (subRes.status === 404) {
      return await reject("SUBSCRIPTION_NOT_FOUND");
    } else {
      // 401/429/5xx: falha temporária ou de configuração. O Asaas deve reenviar.
      return reply({ error: "Authoritative subscription verification failed" }, 500);
    }
    if (authSub.id !== subscriptionId || String(authSub.cycle || "").toUpperCase() !== "MONTHLY") {
      return await reject("INVALID_SUBSCRIPTION");
    }
    if (payloadCustomerId && authSub.customer && payloadCustomerId !== authSub.customer) {
      return await reject("CUSTOMER_MISMATCH");
    }
    const parsedRef = parseStrictRef(authSub.externalReference);
    if (!parsedRef) return await reject("INVALID_EXTERNAL_REFERENCE");
    if (Math.abs(Number(authSub.value) - parsedRef.expectedValue) > 0.01) return await reject("VALUE_MISMATCH");

    let authPayment: any = null;
    if (eventType === "PAYMENT_CONFIRMED" || eventType === "PAYMENT_RECEIVED") {
      if (!payment?.id) return await reject("NO_PAYMENT_ID");
      const payRes = await fetch(`${baseUrl}/payments/${encodeURIComponent(payment.id)}`, { headers: asaasHeaders });
      if (payRes.status === 404) return await reject("PAYMENT_NOT_FOUND");
      if (!payRes.ok) return reply({ error: "Authoritative payment verification failed" }, 500);
      authPayment = await payRes.json().catch(() => null);
      if (!authPayment) return reply({ error: "Invalid Asaas response" }, 500);
      const payStatus = String(authPayment.status || "").toUpperCase();
      if (
        authPayment.subscription !== subscriptionId ||
        authPayment.customer !== authSub.customer ||
        !["CONFIRMED", "RECEIVED", "RECEIVED_IN_CASH"].includes(payStatus) ||
        !paymentMatchesPlan(authPayment, parsedRef.expectedValue)
      ) {
        return await reject("PAYMENT_MISMATCH");
      }
    }

    let nextStatus: string | null = null;
    let nextPeriodEnd: string | null = null;
    if (eventType === "PAYMENT_CONFIRMED" || eventType === "PAYMENT_RECEIVED") {
      nextStatus = "active";
      nextPeriodEnd = computeNextPeriodEnd(authPayment ?? payment, authSub);
    } else if (eventType === "PAYMENT_OVERDUE" || eventType === "PAYMENT_CHARGEBACK_REQUESTED") {
      nextStatus = "past_due";
    } else if (
      eventType === "SUBSCRIPTION_DELETED" ||
      eventType === "SUBSCRIPTION_INACTIVATED" ||
      eventType === "PAYMENT_REFUNDED"
    ) {
      nextStatus = "canceled";
    }

    const eventAtRaw = payload?.dateCreated || authPayment?.confirmedDate || payment?.confirmedDate || payment?.dateCreated || null;
    const eventAt = eventAtRaw && !Number.isNaN(Date.parse(eventAtRaw))
      ? new Date(eventAtRaw).toISOString()
      : new Date().toISOString();

    const { data, error } = await admin.rpc("asaas_apply_webhook_event", {
      _event_id: eventId,
      _event_type: eventType,
      _payment_id: payment?.id ?? null,
      _subscription_id: subscriptionId,
      _customer_id: authSub.customer ?? payloadCustomerId,
      _user_id: parsedRef.userId,
      _tier: parsedRef.tier,
      _extra_units: parsedRef.extraUnits,
      _next_status: nextStatus,
      _next_period_end: nextPeriodEnd,
      _event_at: eventAt,
    });

    if (error) {
      console.error("[ASAAS-WEBHOOK] RPC failed:", error);
      return new Response(JSON.stringify({ error: "Transactional apply failed" }), { status: 500 });
    }

    return new Response(JSON.stringify({ received: true, event: eventType, outcome: data }), {
      status: 200, headers: { "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("[ASAAS-WEBHOOK] error:", e);
    return new Response(JSON.stringify({ error: "Internal error" }), { status: 500 });
  }
});
