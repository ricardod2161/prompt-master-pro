import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const logStep = (step: string, details?: Record<string, unknown>) => {
  const detailsStr = details ? ` - ${JSON.stringify(details)}` : '';
  console.log(`[CREATE-CHECKOUT] ${step}${detailsStr}`);
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

  try {
    logStep("Function started");

    const { priceId } = await req.json();
    const plans:Record<string,{tier:string;amount:number}>={
      "price_1SwvpCKBKtRrb6BSnwobSyQd":{tier:"starter",amount:9900},
      "price_1SwvqQKBKtRrb6BSLNrUrF2y":{tier:"pro",amount:19900},
      "price_1SwvqoKBKtRrb6BSPU4IcDyP":{tier:"enterprise",amount:39900},
    };
    if(typeof priceId!=="string" || !Object.hasOwn(plans,priceId))throw new Error("Plano inválido.");
    const plan=plans[priceId];
    logStep("Price ID received", { priceId });

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      throw new Error("No authorization header provided");
    }

    const token = authHeader.replace("Bearer ", "");
    const authClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: claimsData, error: claimsError } = await authClient.auth.getClaims(token);
    if (claimsError || !claimsData?.claims?.sub) {
      throw new Error("User not authenticated");
    }
    
    const userEmail = claimsData.claims.email as string;
    if (!userEmail) {
      throw new Error("User email not available in token");
    }
    logStep("User authenticated");

    const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
    if (!stripeKey) {
      throw new Error("STRIPE_SECRET_KEY is not set");
    }

    const stripe = new Stripe(stripeKey, { apiVersion: "2025-08-27.basil" });

    const price=await stripe.prices.retrieve(priceId);
    if(!price.active||price.currency!=="brl"||price.unit_amount!==plan.amount||price.recurring?.interval!=="month"||price.recurring.interval_count!==1)throw new Error("Preço comercial não validado. Entre em contato com o suporte.");
    // Check if customer already exists
    const customers = await stripe.customers.list({ email: userEmail, limit: 1 });
    let customerId: string | undefined;
    
    if (customers.data.length > 0) {
      customerId = customers.data[0].id;
      logStep("Existing customer found", { customerId });

      // Check if user already has an active or trialing subscription
      const subscriptions = await stripe.subscriptions.list({
        customer: customerId,
        status: "all",
        limit: 10,
      });

      const hasActiveOrTrialing = subscriptions.data.some(
        (sub) => sub.status === "active" || sub.status === "trialing"
      );

      if (hasActiveOrTrialing) {
        logStep("User already has active or trialing subscription");
        return new Response(JSON.stringify({ 
          error: "Você já possui uma assinatura ativa. Gerencie sua assinatura atual.",
          hasActiveSubscription: true 
        }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
          status: 200,
        });
      }
    }

    const origin=Deno.env.get("APP_URL")||"https://restaurantos-neon-tau.vercel.app";

    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      customer_email: customerId ? undefined : userEmail,
      line_items: [
        {
          price: priceId,
          quantity: 1,
        },
      ],
      mode: "subscription",
      subscription_data: {
        trial_period_days: 14,
        metadata:{user_id:claimsData.claims.sub,tier:plan.tier},
      },
      success_url: `${origin}/subscription-success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/pricing`,
      client_reference_id:claimsData.claims.sub,
      metadata:{user_id:claimsData.claims.sub,tier:plan.tier},
      allow_promotion_codes: true,
      billing_address_collection: "required",
    });

    logStep("Checkout session created", { sessionId: session.id, url: session.url });

    return new Response(JSON.stringify({ url: session.url }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 200,
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    logStep("ERROR in create-checkout", { message: errorMessage });
    return new Response(JSON.stringify({ error: errorMessage }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 500,
    });
  }
});
