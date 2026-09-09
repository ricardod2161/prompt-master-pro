import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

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

  try {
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
