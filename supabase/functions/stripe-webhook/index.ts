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
    return new Response(JSON.stringify({ error: "Not configured" }), { status: 500 });
  }

  const signature = req.headers.get("stripe-signature");
  if (!signature) return new Response(JSON.stringify({ error: "Missing signature" }), { status: 400 });

  const stripe = new Stripe(stripeKey, { apiVersion: "2025-08-27.basil" });
  const rawBody = await req.text();

  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(rawBody, signature, webhookSecret);
  } catch (err) {
    console.error("[STRIPE-WEBHOOK] Invalid signature");
    return new Response(JSON.stringify({ error: "Invalid signature" }), { status: 400 });
  }

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Idempotency: one row per Stripe event id.
  const { error: dupError } = await admin
    .from("stripe_webhook_events")
    .insert({ event_id: event.id, event_type: event.type });
  if (dupError) {
    console.log(`[STRIPE-WEBHOOK] Event ${event.id} already processed`);
    return new Response(JSON.stringify({ received: true, duplicate: true }), { status: 200 });
  }

  try {
    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      const orderId = session.metadata?.order_id;
      const unitId = session.metadata?.unit_id;

      if (!orderId || !unitId) {
        console.warn("[STRIPE-WEBHOOK] Session without order metadata");
        return new Response(JSON.stringify({ received: true }), { status: 200 });
      }

      const { data: order } = await admin
        .from("orders")
        .select("id, unit_id, total_price, status")
        .eq("id", orderId)
        .eq("unit_id", unitId)
        .maybeSingle();

      if (!order) {
        console.warn("[STRIPE-WEBHOOK] Order not found for session");
        return new Response(JSON.stringify({ received: true }), { status: 200 });
      }

      const paidCents = session.amount_total ?? 0;
      const expectedCents = Math.round(Number(order.total_price) * 100);
      const currency = (session.currency ?? "").toLowerCase();

      if (currency !== "brl" || Math.abs(paidCents - expectedCents) > 1) {
        console.error(
          `[STRIPE-WEBHOOK] Amount/currency mismatch order=${orderId} paid=${paidCents} expected=${expectedCents} currency=${currency}`,
        );
        return new Response(JSON.stringify({ received: true, mismatch: true }), { status: 200 });
      }

      await admin.from("order_payments").insert({
        order_id: order.id,
        method: "credit",
        amount: paidCents / 100,
      });

      if (order.status === "pending") {
        await admin.from("orders").update({ status: "preparing" }).eq("id", order.id);
      }

      await admin
        .from("stripe_webhook_events")
        .update({
          session_id: session.id,
          order_id: order.id,
          unit_id: unitId,
          amount_total: paidCents / 100,
          currency,
        })
        .eq("event_id", event.id);

      console.log(`[STRIPE-WEBHOOK] Payment confirmed for order ${order.id}`);
    }

    return new Response(JSON.stringify({ received: true }), { status: 200 });
  } catch (e) {
    console.error("[STRIPE-WEBHOOK] Handler error:", e instanceof Error ? e.message : e);
    return new Response(JSON.stringify({ error: "Handler error" }), { status: 500 });
  }
});
