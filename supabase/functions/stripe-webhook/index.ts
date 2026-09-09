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

  // Idempotency: the event is first recorded as "received"; it only becomes
  // "processed" after every database operation succeeded.
  const { error: insertError } = await admin
    .from("stripe_webhook_events")
    .insert({ event_id: event.id, event_type: event.type, status: "received" });

  if (insertError) {
    // 23505 = unique_violation -> genuine duplicate delivery
    if ((insertError as { code?: string }).code === "23505") {
      const { data: existing } = await admin
        .from("stripe_webhook_events")
        .select("status")
        .eq("event_id", event.id)
        .maybeSingle();
      if (existing?.status === "processed") {
        return new Response(JSON.stringify({ received: true, duplicate: true }), { status: 200 });
      }
      // A previous attempt failed halfway: let Stripe retry later.
      return new Response(JSON.stringify({ error: "Retry" }), { status: 500 });
    }
    console.error("[STRIPE-WEBHOOK] Ledger insert failed");
    return new Response(JSON.stringify({ error: "Ledger error" }), { status: 500 });
  }

  const fail = async (reason: string, status = 500) => {
    await admin
      .from("stripe_webhook_events")
      .update({ status: "failed", payload: { reason } })
      .eq("event_id", event.id);
    console.error(`[STRIPE-WEBHOOK] ${reason}`);
    return new Response(JSON.stringify({ error: reason }), { status });
  };

  try {
    const handled = new Set([
      "checkout.session.completed",
      "checkout.session.async_payment_succeeded",
    ]);

    if (!handled.has(event.type)) {
      await admin.from("stripe_webhook_events").update({ status: "processed" }).eq("event_id", event.id);
      return new Response(JSON.stringify({ received: true, ignored: true }), { status: 200 });
    }

    const session = event.data.object as Stripe.Checkout.Session;

    if (session.payment_status !== "paid" || session.mode !== "payment") {
      await admin.from("stripe_webhook_events").update({ status: "processed" }).eq("event_id", event.id);
      return new Response(JSON.stringify({ received: true, unpaid: true }), { status: 200 });
    }

    const orderId = session.metadata?.order_id;
    const unitId = session.metadata?.unit_id;
    if (!orderId || !unitId) {
      await admin.from("stripe_webhook_events").update({ status: "processed" }).eq("event_id", event.id);
      return new Response(JSON.stringify({ received: true, noMetadata: true }), { status: 200 });
    }

    const { data: order, error: orderError } = await admin
      .from("orders")
      .select("id, unit_id, total_price, status")
      .eq("id", orderId)
      .eq("unit_id", unitId)
      .maybeSingle();

    if (orderError) return await fail("Order lookup failed");
    if (!order) {
      await admin.from("stripe_webhook_events").update({ status: "processed" }).eq("event_id", event.id);
      return new Response(JSON.stringify({ received: true, noOrder: true }), { status: 200 });
    }

    const paidCents = session.amount_total ?? 0;
    const expectedCents = Math.round(Number(order.total_price) * 100);
    const currency = (session.currency ?? "").toLowerCase();

    if (currency !== "brl" || Math.abs(paidCents - expectedCents) > 1) {
      await admin
        .from("stripe_webhook_events")
        .update({
          status: "failed",
          session_id: session.id,
          order_id: order.id,
          unit_id: unitId,
          payload: { reason: "amount_or_currency_mismatch", paidCents, expectedCents, currency },
        })
        .eq("event_id", event.id);
      // Not retryable: the mismatch will not fix itself.
      return new Response(JSON.stringify({ received: true, mismatch: true }), { status: 200 });
    }

    // Claim the session id first: the unique index makes double payment impossible.
    const { error: claimError } = await admin
      .from("stripe_webhook_events")
      .update({
        session_id: session.id,
        order_id: order.id,
        unit_id: unitId,
        amount_total: paidCents / 100,
        currency,
      })
      .eq("event_id", event.id);

    if (claimError) {
      if ((claimError as { code?: string }).code === "23505") {
        await admin.from("stripe_webhook_events").update({ status: "processed" }).eq("event_id", event.id);
        return new Response(JSON.stringify({ received: true, duplicateSession: true }), { status: 200 });
      }
      return await fail("Session claim failed");
    }

    const { error: payError } = await admin.from("order_payments").insert({
      order_id: order.id,
      method: "credit",
      amount: paidCents / 100,
    });
    if (payError) return await fail("Payment insert failed");

    if (order.status === "pending") {
      const { error: updError } = await admin
        .from("orders")
        .update({ status: "preparing" })
        .eq("id", order.id);
      if (updError) return await fail("Order update failed");
    }

    const { error: doneError } = await admin
      .from("stripe_webhook_events")
      .update({ status: "processed" })
      .eq("event_id", event.id);
    if (doneError) return await fail("Ledger finalize failed");

    console.log(`[STRIPE-WEBHOOK] Payment confirmed for order ${order.id}`);
    return new Response(JSON.stringify({ received: true }), { status: 200 });
  } catch (e) {
    return await fail(`Handler error: ${e instanceof Error ? e.message : "unknown"}`);
  }
});
