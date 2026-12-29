import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Webhook server-to-server do Asaas: valida token no header `asaas-access-token`
// e atualiza `owner_plans` com idempotência em `asaas_webhook_events`.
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
    const eventType: string = payload?.event ?? "";
    const payment = payload?.payment ?? null;
    const subscription = payload?.subscription ?? null;
    const eventId: string = payload?.id || `${eventType}:${payment?.id || subscription?.id || Date.now()}`;

    // Idempotência: ignora eventos já processados
    const { data: existingEvent } = await admin
      .from("asaas_webhook_events")
      .select("event_id")
      .eq("event_id", eventId)
      .maybeSingle();

    if (existingEvent) {
      return new Response(JSON.stringify({ received: true, duplicate: true }), { status: 200 });
    }

    const subscriptionId: string | null = payment?.subscription ?? subscription?.id ?? null;
    const customerId: string | null = payment?.customer ?? subscription?.customer ?? null;
    const extRef: string = payment?.externalReference ?? subscription?.externalReference ?? "";

    // Resolve user_id + tier + extraUnits
    let userId: string | null = null;
    let tierFromRef: string | null = null;
    let extraFromRef = 0;

    if (extRef && extRef.includes("|")) {
      const [u, t, ex] = extRef.split("|");
      if (u && u.length === 36) userId = u;
      if (t && ["starter", "pro", "enterprise"].includes(t)) tierFromRef = t;
      extraFromRef = Number(ex) || 0;
    }

    if (!userId && subscriptionId) {
      const { data } = await admin.from("owner_plans").select("user_id")
        .eq("asaas_subscription_id", subscriptionId).maybeSingle();
      userId = data?.user_id ?? null;
    }
    if (!userId && customerId) {
      const { data } = await admin.from("owner_plans").select("user_id")
        .eq("asaas_customer_id", customerId).maybeSingle();
      userId = data?.user_id ?? null;
    }

    // Mapeia evento Asaas -> status interno em owner_plans
    let nextStatus: string | null = null;
    let nextPeriodEnd: string | null = null;

    if (eventType === "PAYMENT_CONFIRMED" || eventType === "PAYMENT_RECEIVED") {
      nextStatus = "active";
      nextPeriodEnd = new Date(Date.now() + 32 * 24 * 60 * 60 * 1000).toISOString();
    } else if (eventType === "PAYMENT_OVERDUE") {
      nextStatus = "past_due";
    } else if (
      eventType === "SUBSCRIPTION_DELETED" ||
      eventType === "SUBSCRIPTION_INACTIVATED" ||
      eventType === "PAYMENT_REFUNDED"
    ) {
      nextStatus = "canceled";
    }

    if (userId && nextStatus) {
      const { data: current } = await admin
        .from("owner_plans")
        .select("tier, extra_units, current_period_end")
        .eq("user_id", userId)
        .maybeSingle();

      await admin.from("owner_plans").upsert({
        user_id: userId,
        tier: tierFromRef ?? current?.tier ?? "starter",
        status: nextStatus,
        extra_units: tierFromRef ? extraFromRef : (current?.extra_units ?? 0),
        billing_provider: "asaas",
        asaas_customer_id: customerId ?? undefined,
        asaas_subscription_id: subscriptionId ?? undefined,
        current_period_end: nextPeriodEnd ?? current?.current_period_end ?? null,
        asaas_last_event_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id" });
    }

    await admin.from("asaas_webhook_events").insert({
      event_id: eventId,
      event_type: eventType,
      payment_id: payment?.id ?? null,
      subscription_id: subscriptionId,
      user_id: userId,
      status: userId && nextStatus ? "applied" : "ignored",
    });

    return new Response(JSON.stringify({ received: true, event: eventType, status: nextStatus }), {
      status: 200, headers: { "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("[ASAAS-WEBHOOK] error:", e);
    return new Response(JSON.stringify({ error: "Internal error" }), { status: 500 });
  }
});
