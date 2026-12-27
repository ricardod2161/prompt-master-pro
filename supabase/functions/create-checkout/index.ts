import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { tierPriceIds, extraUnitPriceId, isKnownPriceId, type Tier } from "../_shared/stripe-plans.ts";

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

    // [Correção M4 — 17/12/2026, NÃO PUBLICADA] O priceId NUNCA é aceite às cegas:
    // só os três preços oficiais (fonte: src/lib/subscription-tiers.ts) passam.
    // O cliente pode enviar { tier } (preferido) ou { priceId } (compatibilidade);
    // nos dois casos o servidor resolve/valida contra a lista fixa abaixo.
    // ATENÇÃO: se a tabela de preços mudar (decisão D1 do dono), atualizar AQUI
    // e em subscription-tiers.ts na mesma alteração.
    const TIER_PRICE_IDS = tierPriceIds();

    const body = await req.json();
    const requestedTier = typeof body?.tier === "string" ? body.tier : null;
    let priceId: string | null = null;

    if (requestedTier) {
      priceId = Object.hasOwn(TIER_PRICE_IDS,requestedTier) ? TIER_PRICE_IDS[requestedTier as Tier] : null;
      if (!priceId) {
        throw new Error("Invalid subscription tier");
      }
    } else if (typeof body?.priceId === "string") {
      if (!isKnownPriceId(body.priceId) || body.priceId === extraUnitPriceId()) {
        throw new Error("Invalid price ID");
      }
      priceId = body.priceId;
    }

    if (!priceId) {
      throw new Error("Price ID is required");
    }
    const tierName: Tier = (requestedTier as Tier) ??
      (Object.entries(TIER_PRICE_IDS).find(([, id]) => id === priceId)?.[0] as Tier);
    const extraUnits = Number(body?.extraUnits ?? 0);
    if(!Number.isInteger(extraUnits)||extraUnits<0||extraUnits>20)throw new Error("Quantidade de unidades extras inválida");
    if (extraUnits > 0 && !extraUnitPriceId()) {
      throw new Error("Unidade extra ainda não configurada");
    }
    logStep("Price ID validated", { priceId, requestedTier, extraUnits });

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

    const amounts: Record<Tier,number>={starter:9900,pro:19900,enterprise:39900};
    const verifyPrice=async(id:string,amount:number)=>{
      const p=await stripe.prices.retrieve(id);
      if(!p.active||p.currency!=="brl"||p.unit_amount!==amount||p.recurring?.interval!=="month"||p.recurring.interval_count!==1)throw new Error("Preço comercial não validado. Entre em contato com o suporte.");
    };
    await verifyPrice(priceId,amounts[tierName]);
    if(extraUnits>0)await verifyPrice(extraUnitPriceId()!,7900);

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

    const origin = Deno.env.get("APP_URL") || "https://restaurantos-neon-tau.vercel.app";

    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      customer_email: customerId ? undefined : userEmail,
      line_items: [
        { price: priceId, quantity: 1 },
        ...(extraUnits > 0
          ? [{ price: extraUnitPriceId()!, quantity: extraUnits }]
          : []),
      ],
      client_reference_id: claimsData.claims.sub as string,
      metadata: { user_id: claimsData.claims.sub as string, tier: tierName },
      mode: "subscription",
      subscription_data: {
        trial_period_days: 14,
        metadata: { user_id: claimsData.claims.sub as string, tier: tierName },
      },
      success_url: `${origin}/subscription-success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/pricing`,
      allow_promotion_codes: true,
      billing_address_collection: "required",
    });

    logStep("Checkout session created", { sessionId: session.id });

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
