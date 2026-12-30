import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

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
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Método não permitido" }), { status: 405 });
  }

  const expectedToken = Deno.env.get("ASAAS_WEBHOOK_TOKEN");
  if (!expectedToken) {
    console.error("[ASAAS-WEBHOOK] Missing ASAAS_WEBHOOK_TOKEN");
    return new Response(JSON.stringify({ error: "Webhook not configured" }), { status: 503 });
  }

  const receivedToken = req.headers.get("asaas-access-token") ?? "";
  if (receivedToken !== expectedToken) {
    console.error("[ASAAS-WEBHOOK] Invalid token");
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
  }

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  try {
    const payload = await req.json();
    const eventType: string = typeof payload?.event === "string" ? payload.event.trim() : "";
    if (!eventType) {
      return new Response(JSON.stringify({ error: "Invalid event type" }), { status: 400 });
    }

    const payment = payload?.payment ?? null;
    const subscription = payload?.subscription ?? null;
    const eventId: string = payload?.id || `${eventType}:${payment?.id || subscription?.id || "unknown"}`;

    const asaasEnv = (Deno.env.get("ASAAS_ENVIRONMENT") ?? "sandbox").toLowerCase();
    const invoiceUrl: string = String(payment?.invoiceUrl ?? "");
    if (invoiceUrl) {
      const isSandboxUrl = invoiceUrl.includes("sandbox.asaas.com");
      if (asaasEnv === "sandbox" && !isSandboxUrl && invoiceUrl.includes("asaas.com")) {
        console.error("[ASAAS-WEBHOOK] Environment mismatch: production URL in sandbox mode");
        return new Response(JSON.stringify({ error: "Environment mismatch" }), { status: 400 });
      }
      if (asaasEnv === "production" && isSandboxUrl) {
        console.error("[ASAAS-WEBHOOK] Environment mismatch: sandbox URL in production mode");
        return new Response(JSON.stringify({ error: "Environment mismatch" }), { status: 400 });
      }
    }

    const subscriptionId: string | null = payment?.subscription ?? subscription?.id ?? null;
    const customerId: string | null = payment?.customer ?? subscription?.customer ?? null;
    const extRef: string = payment?.externalReference ?? subscription?.externalReference ?? "";

    if (!subscriptionId && !customerId) {
      return new Response(JSON.stringify({ error: "Missing subscription or customer identifier" }), { status: 400 });
    }

    if (payment?.value !== undefined && payment?.value !== null) {
      const numVal = Number(payment.value);
      if (!Number.isFinite(numVal) || numVal < 0) {
        return new Response(JSON.stringify({ error: "Invalid payment value" }), { status: 400 });
      }
    }

    let userId: string | null = null;
    let tierFromRef: string | null = null;
    let extraFromRef: number | null = null;

    if (extRef && extRef.includes("|")) {
      const [u, t, ex] = extRef.split("|");
      if (u && /^[0-9a-f-]{36}$/i.test(u)) userId = u;
      // Enterprise permanece bloqueado comercialmente
      if (t && ["starter", "pro"].includes(t.toLowerCase())) tierFromRef = t.toLowerCase();
      extraFromRef = Math.max(0, Math.min(20, Number(ex) || 0));
    }

    let nextStatus: string | null = null;
    let nextPeriodEnd: string | null = null;

    if (eventType === "PAYMENT_CONFIRMED" || eventType === "PAYMENT_RECEIVED") {
      nextStatus = "active";
      nextPeriodEnd = computeNextPeriodEnd(payment, subscription);
    } else if (eventType === "PAYMENT_OVERDUE") {
      nextStatus = "past_due";
    } else if (
      eventType === "SUBSCRIPTION_DELETED" ||
      eventType === "SUBSCRIPTION_INACTIVATED" ||
      eventType === "PAYMENT_REFUNDED"
    ) {
      nextStatus = "canceled";
    }

    const eventAtRaw = payload?.dateCreated || payment?.confirmedDate || payment?.dateCreated || null;
    const eventAt = eventAtRaw && !Number.isNaN(Date.parse(eventAtRaw))
      ? new Date(eventAtRaw).toISOString()
      : new Date().toISOString();

    const { data, error } = await admin.rpc("asaas_apply_webhook_event", {
      _event_id: eventId,
      _event_type: eventType,
      _payment_id: payment?.id ?? null,
      _subscription_id: subscriptionId,
      _customer_id: customerId,
      _user_id: userId,
      _tier: tierFromRef,
      _extra_units: extraFromRef,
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
