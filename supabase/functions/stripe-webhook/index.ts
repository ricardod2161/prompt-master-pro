import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { tierFromPriceId, extraUnitPriceId, type Tier } from "../_shared/stripe-plans.ts";

// Stripe posts server-to-server: no CORS, no JWT — only signature validation.
serve(async (req) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Método não permitido" }), { status: 405 });
  }

  const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
  const webhookSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
  if (!stripeKey || !webhookSecret) {
    console.error("[STRIPE-WEBHOOK] Missing STRIPE_SECRET_KEY or STRIPE_WEBHOOK_SECRET");
    return new Response(JSON.stringify({ error: "Not configured" }), { status: 503 });
  }

  const signature = req.headers.get("stripe-signature");
  if (!signature) return new Response(JSON.stringify({ error: "Missing signature" }), { status: 400 });

  const stripe = new Stripe(stripeKey, { apiVersion: "2025-08-27.basil" });

  // Signature must be validated against the RAW body.
  const rawBody = await req.text();

  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(rawBody, signature, webhookSecret);
  } catch (_err) {
    console.error("[STRIPE-WEBHOOK] Invalid signature");
    return new Response(JSON.stringify({ error: "Invalid signature" }), { status: 400 });
  }

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const ok = (body: Record<string, unknown>) =>
    new Response(JSON.stringify({ received: true, ...body }), { status: 200 });

  // ---- Atomic claim: 'duplicate' | 'claimed' | 'busy' (with a lease id) ----
  const { data: claim, error: claimError } = await admin.rpc("stripe_claim_event", {
    _event_id: event.id,
    _event_type: event.type,
  });

  if (claimError) {
    console.error("[STRIPE-WEBHOOK] Claim failed");
    return new Response(JSON.stringify({ error: "Ledger error" }), { status: 500 });
  }

  const claimResult = (claim as { result?: string; lease?: string } | null)?.result;
  const lease = (claim as { lease?: string } | null)?.lease ?? null;

  if (claimResult === "duplicate") return ok({ duplicate: true });
  if (claimResult === "busy") {
    // Another instance holds the event right now — ask Stripe to retry later.
    return new Response(JSON.stringify({ error: "In progress" }), { status: 500 });
  }

  // Retryable failure: Stripe will deliver the event again. A processed event is
  // never downgraded to failed (guarded by state + lease inside the function).
  const retry = async (reason: string) => {
    await admin.rpc("stripe_fail_event", { _event_id: event.id, _reason: reason, _lease: lease });
    console.error(`[STRIPE-WEBHOOK] retryable: ${reason}`);
    return new Response(JSON.stringify({ error: reason }), { status: 500 });
  };

  // Terminal outcome with no financial effect.
  const finish = async (reason: string, body: Record<string, unknown>) => {
    const { error } = await admin.rpc("stripe_finish_event", {
      _event_id: event.id,
      _reason: reason,
      _lease: lease,
    });
    if (error) return await retry("Ledger finalize failed");
    return ok(body);
  };


  // ---- Assinatura -> owner_plans (Fase 2) ----
  // Só este webhook escreve owner_plans. Idempotência pelo ledger
  // stripe_claim_event (acima); fora de ordem pelo event.created gravado.
  const STATUS_MAP: Record<string, string> = {
    trialing: "trialing", active: "active", past_due: "past_due",
    unpaid: "past_due", canceled: "canceled", incomplete: "incomplete",
    incomplete_expired: "canceled", paused: "past_due",
  };

  const applySubscription = async (
    sub: Stripe.Subscription,
    userIdHint: string | null,
  ): Promise<"applied" | "stale" | "no_user" | "error"> => {
    const customerId = typeof sub.customer === "string" ? sub.customer : sub.customer?.id;
    let userId = userIdHint ?? (sub.metadata?.user_id as string | undefined) ?? null;

    if (!userId) {
      const { data } = await admin.from("owner_plans").select("user_id")
        .eq("stripe_subscription_id", sub.id).maybeSingle();
      userId = data?.user_id ?? null;
    }
    if (!userId && customerId) {
      const { data } = await admin.from("owner_plans").select("user_id")
        .eq("stripe_customer_id", customerId).maybeSingle();
      userId = data?.user_id ?? null;
    }
    if (!userId) return "no_user";

    const { data: current } = await admin.from("owner_plans")
      .select("tier, stripe_event_created_at").eq("user_id", userId).maybeSingle();
    if (current && Number(current.stripe_event_created_at ?? 0) > event.created) return "stale";

    let tier: Tier | null = (sub.metadata?.tier as Tier | undefined) ?? null;
    let extraUnits = 0;
    for (const item of sub.items?.data ?? []) {
      const priceId = item.price?.id;
      const t = tierFromPriceId(priceId);
      if (t) tier = t;
      if (priceId && priceId === extraUnitPriceId()) extraUnits = item.quantity ?? 0;
    }
    if (!tier) tier = (current?.tier as Tier | undefined) ?? "starter";

    const periodEnd = (sub as unknown as { current_period_end?: number }).current_period_end;
    const { error } = await admin.from("owner_plans").upsert({
      user_id: userId,
      tier,
      status: STATUS_MAP[sub.status] ?? "incomplete",
      extra_units: extraUnits,
      stripe_customer_id: customerId ?? null,
      stripe_subscription_id: sub.id,
      stripe_event_created_at: event.created,
      current_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
      updated_at: new Date().toISOString(),
    }, { onConflict: "user_id" });
    return error ? "error" : "applied";
  };

  const handleSubscriptionEvent = async (): Promise<Response> => {
    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.mode !== "subscription") return await finish("not_subscription", { ignored: true });
      const subId = typeof session.subscription === "string"
        ? session.subscription : session.subscription?.id;
      if (!subId) return await finish("missing_subscription", { noSubscription: true });
      const sub = await stripe.subscriptions.retrieve(subId);
      const userId = session.client_reference_id ?? session.metadata?.user_id ?? null;
      const r = await applySubscription(sub, userId);
      if (r === "error") return await retry("owner_plans write failed");
      return await finish(`subscription_${r}`, { subscription: r });
    }
    if (event.type.startsWith("customer.subscription.")) {
      const sub = event.data.object as Stripe.Subscription;
      const r = await applySubscription(sub, null);
      if (r === "error") return await retry("owner_plans write failed");
      if (r === "no_user") return await finish("subscription_no_user", { noUser: true });
      return await finish(`subscription_${r}`, { subscription: r });
    }
    if (event.type === "invoice.paid" || event.type === "invoice.payment_failed") {
      const invoice = event.data.object as Stripe.Invoice;
      const subId = typeof (invoice as unknown as { subscription?: string | { id: string } }).subscription === "string"
        ? (invoice as unknown as { subscription: string }).subscription
        : (invoice as unknown as { subscription?: { id: string } }).subscription?.id;
      if (!subId) return await finish("invoice_no_subscription", { ignored: true });
      const sub = await stripe.subscriptions.retrieve(subId);
      // invoice.payment_failed: status do Stripe já reflete past_due; se
      // ainda vier active, força past_due sem apagar dados.
      if (event.type === "invoice.payment_failed" && sub.status === "active") {
        (sub as unknown as { status: string }).status = "past_due";
      }
      const r = await applySubscription(sub, null);
      if (r === "error") return await retry("owner_plans write failed");
      if (r === "no_user") return await finish("invoice_no_user", { noUser: true });
      return await finish(`invoice_${r}`, { subscription: r });
    }
    return await finish("ignored_event_type", { ignored: true });
  };

  try {
    const subscriptionEvents = new Set([
      "customer.subscription.created",
      "customer.subscription.updated",
      "customer.subscription.deleted",
      "invoice.paid",
      "invoice.payment_failed",
    ]);
    if (subscriptionEvents.has(event.type)) return await handleSubscriptionEvent();
    if (event.type === "checkout.session.completed" &&
        (event.data.object as Stripe.Checkout.Session).mode === "subscription") {
      return await handleSubscriptionEvent();
    }

    const handled = new Set([
      "checkout.session.completed",
      "checkout.session.async_payment_succeeded",
    ]);

    if (!handled.has(event.type)) return await finish("ignored_event_type", { ignored: true });

    const session = event.data.object as Stripe.Checkout.Session;

    if (session.payment_status !== "paid" || session.mode !== "payment") {
      return await finish("not_paid_or_wrong_mode", { unpaid: true });
    }

    const orderId = session.metadata?.order_id;
    const unitId = session.metadata?.unit_id;
    if (!orderId || !unitId) return await finish("missing_metadata", { noMetadata: true });

    const { data: order, error: orderError } = await admin
      .from("orders")
      .select("id, unit_id, total_price, status")
      .eq("id", orderId)
      .eq("unit_id", unitId)
      .maybeSingle();

    if (orderError) return await retry("Order lookup failed");
    if (!order) return await finish("order_not_found", { noOrder: true });

    const paidCents = session.amount_total ?? 0;
    const expectedCents = Math.round(Number(order.total_price) * 100);
    const currency = (session.currency ?? "").toLowerCase();

    // Mismatch is not retryable — it will never fix itself. Recorded for audit
    // with amounts only (no customer data, no session payload).
    if (currency !== "brl" || Math.abs(paidCents - expectedCents) > 1) {
      const { error: mismatchError } = await admin
        .from("stripe_webhook_events")
        .update({
          status: "processed",
          locked_at: null,
          lease_id: null,
          session_id: session.id,
          order_id: order.id,
          unit_id: unitId,
          amount_total: paidCents / 100,
          currency,
          payload: { reason: "amount_or_currency_mismatch", paidCents, expectedCents, currency },
        })
        .eq("event_id", event.id)
        .neq("status", "processed");

      if (mismatchError) return await retry("Ledger mismatch write failed");
      return ok({ mismatch: true });
    }

    // Payment insert + order update + event completion happen inside ONE
    // PostgreSQL transaction. The unique stripe_session_id makes a duplicate
    // charge impossible even if a previous attempt died right after inserting.
    const { data: applied, error: applyError } = await admin.rpc("stripe_apply_payment", {
      _event_id: event.id,
      _session_id: session.id,
      _order_id: order.id,
      _unit_id: unitId,
      _amount: paidCents / 100,
      _currency: currency,
      _lease: lease,
    });

    if (applyError) {
      const msg = applyError.message || "";
      if (msg.includes("ORDER_NOT_FOUND")) return await finish("order_vanished", { noOrder: true });
      return await retry("Apply payment failed");
    }

    console.log(
      `[STRIPE-WEBHOOK] order ${order.id} settled (new payment: ${
        (applied as { payment_inserted?: boolean } | null)?.payment_inserted === true
      })`,
    );
    return ok({});
  } catch (e) {
    return await retry(`Handler error: ${e instanceof Error ? e.message : "unknown"}`);
  }
});
