import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const logStep = (step: string, details?: Record<string, unknown>) => {
  const detailsStr = details ? ` - ${JSON.stringify(details)}` : '';
  console.log(`[CHECK-SUBSCRIPTION] ${step}${detailsStr}`);
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Não autenticado" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 401,
      });
    }

    const token = authHeader.slice(7);
    const serviceClient = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: userData, error: userError } = await serviceClient.auth.getUser(token);
    if (userError || !userData?.user?.email) {
      return new Response(JSON.stringify({ error: "Sessão inválida" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 401,
      });
    }

    const userId = userData.user.id;
    logStep("User authenticated", { userId });

    const { data: override } = await serviceClient
      .from("access_overrides")
      .select("tier, expires_at")
      .eq("user_id", userId)
      .eq("is_active", true)
      .or("expires_at.is.null,expires_at.gt.now()")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (override) {
      return new Response(JSON.stringify({
        subscribed: true,
        tier: override.tier,
        productId: null,
        subscriptionEnd: override.expires_at,
        status: "manual_override",
        isTrialing: false,
        trialEnd: null,
        isManualOverride: true,
        cancelAtPeriodEnd: false,
        hasAsaasSubscription: false,
      }), { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 });
    }

    const { data: ownerPlan } = await serviceClient
      .from("owner_plans")
      .select("tier, status, cancel_at_period_end, asaas_subscription_id, current_period_end")
      .eq("user_id", userId)
      .maybeSingle();

    if (ownerPlan && ownerPlan.status !== "incomplete") {
      const periodEndMs = ownerPlan.current_period_end ? new Date(ownerPlan.current_period_end).getTime() : null;
      const isExpired = periodEndMs !== null && periodEndMs <= Date.now();
      const hasPaidAccess =
        !isExpired &&
        (ownerPlan.status === "active" ||
          ownerPlan.status === "trialing" ||
          (ownerPlan.status === "canceled" && periodEndMs !== null));

      if (hasPaidAccess) {
        return new Response(JSON.stringify({
          subscribed: true,
          tier: ownerPlan.tier,
          productId: null,
          subscriptionEnd: ownerPlan.current_period_end,
          status: ownerPlan.cancel_at_period_end ? "canceling" : ownerPlan.status,
          isTrialing: ownerPlan.status === "trialing",
          trialEnd: ownerPlan.status === "trialing" ? ownerPlan.current_period_end : null,
          cancelAtPeriodEnd: Boolean(ownerPlan.cancel_at_period_end || ownerPlan.status === "canceled"),
          hasAsaasSubscription: Boolean(ownerPlan.asaas_subscription_id),
        }), { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 });
      }

      return new Response(JSON.stringify({
        subscribed: false,
        tier: ownerPlan.tier,
        productId: null,
        subscriptionEnd: ownerPlan.current_period_end,
        status: isExpired ? "expired" : ownerPlan.status,
        isTrialing: false,
        trialEnd: null,
        cancelAtPeriodEnd: Boolean(ownerPlan.cancel_at_period_end),
        hasAsaasSubscription: Boolean(ownerPlan.asaas_subscription_id),
      }), { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 });
    }

    const TRIAL_DAYS = 30;
    const createdAtMs = new Date(userData.user.created_at).getTime();
    const autoTrialEndMs = createdAtMs + TRIAL_DAYS * 24 * 60 * 60 * 1000;
    if (Date.now() < autoTrialEndMs) {
      const end = new Date(autoTrialEndMs).toISOString();
      return new Response(JSON.stringify({
        subscribed: true, tier: "pro", productId: null, subscriptionEnd: end,
        status: "trialing", isTrialing: true, trialEnd: end, isAutoTrial: true,
        cancelAtPeriodEnd: false, hasAsaasSubscription: false,
      }), { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 });
    }

    return new Response(JSON.stringify({
      subscribed: false, tier: null, productId: null, subscriptionEnd: null, status: "expired",
      cancelAtPeriodEnd: false, hasAsaasSubscription: false,
    }), { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    logStep("ERROR in check-subscription", { message: errorMessage });
    return new Response(JSON.stringify({ error: errorMessage }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 500,
    });
  }
});
