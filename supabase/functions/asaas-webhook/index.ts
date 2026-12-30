import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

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

  try {
    const payload = await req.json();
    const eventType: string = typeof payload?.event === "string" ? payload.event.trim() : "";
    if (!eventType) return new Response(JSON.stringify({ error: "Invalid event type" }), { status: 400 });

    const payment = payload?.payment ?? null;
    const subscription = payload?.subscription ?? null;
    const eventId: string = payload?.id || `${eventType}:${payment?.id || subscription?.id || "unknown"}`;

    const subscriptionId: string | null = payment?.subscription ?? subscription?.id ?? null;
    const payloadCustomerId: string | null = payment?.customer ?? subscription?.customer ?? null;

    if (!subscriptionId) {
      return new Response(JSON.stringify({ error: "Missing authoritative subscription identifier" }), { status: 400 });
    }

    // Verificação autoritativa na API do Asaas no ambiente configurado (Sandbox ou Produção)
    const subRes = await fetch(`${baseUrl}/subscriptions/${encodeURIComponent(subscriptionId)}`, { headers: asaasHeaders });
    if (!subRes.ok) {
      console.error("[ASAAS-WEBHOOK] Authoritative subscription lookup failed:", subRes.status, subscriptionId);
      return new Response(JSON.stringify({ error: "Authoritative subscription verification failed" }), { status: 400 });
    }
    const authSub = await subRes.json().catch(() => null);
    if (!authSub || authSub.id !== subscriptionId || String(authSub.cycle || "").toUpperCase() !== "MONTHLY") {
      return new Response(JSON.stringify({ error: "Invalid authoritative subscription object or cycle" }), { status: 400 });
    }
    if (payloadCustomerId && authSub.customer && payloadCustomerId !== authSub.customer) {
      return new Response(JSON.stringify({ error: "Customer mismatch with authoritative subscription" }), { status: 400 });
    }

    const parsedRef = parseStrictRef(authSub.externalReference);
    if (!parsedRef) {
      return new Response(JSON.stringify({ error: "Invalid or missing externalReference on authoritative subscription" }), { status: 400 });
    }
    if (Math.abs(Number(authSub.value) - parsedRef.expectedValue) > 0.01) {
      return new Response(JSON.stringify({ error: "Subscription value mismatch", code: "VALUE_MISMATCH" }), { status: 400 });
    }

    let authPayment: any = null;
    if (eventType === "PAYMENT_CONFIRMED" || eventType === "PAYMENT_RECEIVED") {
      if (!payment?.id) {
        return new Response(JSON.stringify({ error: "Missing payment id for confirmation event" }), { status: 400 });
      }
      const payRes = await fetch(`${baseUrl}/payments/${encodeURIComponent(payment.id)}`, { headers: asaasHeaders });
      if (!payRes.ok) {
        return new Response(JSON.stringify({ error: "Authoritative payment verification failed" }), { status: 400 });
      }
      authPayment = await payRes.json().catch(() => null);
      const payVal = Number(authPayment?.value ?? 0);
      const payStatus = String(authPayment?.status || "").toUpperCase();
      if (
        !authPayment ||
        authPayment.subscription !== subscriptionId ||
        authPayment.customer !== authSub.customer ||
        !["CONFIRMED", "RECEIVED", "RECEIVED_IN_CASH"].includes(payStatus) ||
        !Number.isFinite(payVal) ||
        payVal <= 0 ||
        Math.abs(payVal - parsedRef.expectedValue) > 0.01
      ) {
        return new Response(JSON.stringify({ error: "Authoritative payment validation failed", code: "VALUE_OR_STATUS_MISMATCH" }), { status: 400 });
      }
    }

    let nextStatus: string | null = null;
    let nextPeriodEnd: string | null = null;
    if (eventType === "PAYMENT_CONFIRMED" || eventType === "PAYMENT_RECEIVED") {
      nextStatus = "active";
      nextPeriodEnd = computeNextPeriodEnd(authPayment ?? payment, authSub);
    } else if (eventType === "PAYMENT_OVERDUE") {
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
