import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Health-check Super Admin: restrito a developer.
// Mostra presença de segredos POR NOME (nunca valores) e conectividade real.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const SECRET_NAMES = [
  "OPENAI_API_KEY", "LOVABLE_API_KEY", "ELEVENLABS_API_KEY",
  "EVOLUTION_SERVER_URL", "EVOLUTION_SERVER_API_KEY", "EVOLUTION_ALLOWED_HOSTS",
  "WHATSAPP_WEBHOOK_SECRET",
  "ASAAS_API_KEY", "ASAAS_WEBHOOK_TOKEN", "ASAAS_ENVIRONMENT",
  "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET",
  "FRONTEND_URL", "TABLE_ONLINE_PAYMENT_ENABLED",
];

const FUNCTIONS = [
  "admin-access-override", "analyze-logs", "check-subscription",
  "confirm-credit-purchase", "create-bill-payment", "create-checkout",
  "create-order-payment", "create-public-table-order", "customer-portal",
  "elevenlabs-tts-preview", "generate-marketing-image", "generate-prompt",
  "health-check", "public-table-session", "public-tracking",
  "purchase-credits", "retry-audio-transcription", "send-bill-receipt",
  "send-order-notification", "send-whatsapp-message", "stripe-webhook",
  "test-bot-chat", "test-evolution-connection", "whatsapp-connect",
  "whatsapp-webhook",
];

async function probe(url: string, headers: Record<string, string>): Promise<string> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    const r = await fetch(url, { headers, signal: ctrl.signal });
    clearTimeout(t);
    return r.ok ? "ok" : `http_${r.status}`;
  } catch {
    return "unreachable";
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "Não autenticado" }, 401);

  const admin = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  );
  const anon = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_ANON_KEY") ?? "",
    { global: { headers: { Authorization: authHeader } } },
  );
  const { data: userData, error: userError } = await anon.auth.getUser();
  if (userError || !userData.user) return json({ error: "Não autenticado" }, 401);

  const { data: role } = await admin.from("user_roles").select("role")
    .eq("user_id", userData.user.id).eq("role", "developer").maybeSingle();
  if (!role) return json({ error: "Acesso restrito ao desenvolvedor" }, 403);

  const secrets: Record<string, boolean> = {};
  for (const name of SECRET_NAMES) secrets[name] = Boolean(Deno.env.get(name));

  const { error: dbError } = await admin.from("units").select("id").limit(1);

  const connectivity: Record<string, string> = { database: dbError ? "error" : "ok" };

  if (secrets.ASAAS_API_KEY) {
    const asaasBase = (Deno.env.get("ASAAS_ENVIRONMENT") ?? "sandbox").toLowerCase() === "production"
      ? "https://api.asaas.com/v3"
      : "https://api-sandbox.asaas.com/v3";
    connectivity.asaas = await probe(`${asaasBase}/myAccount/commercialInfo`, {
      access_token: Deno.env.get("ASAAS_API_KEY")!,
    });
  } else connectivity.asaas = "not_configured";

  if (secrets.STRIPE_SECRET_KEY) {
    connectivity.stripe = await probe("https://api.stripe.com/v1/account", {
      Authorization: `Bearer ${Deno.env.get("STRIPE_SECRET_KEY")}`,
    });
  } else {
    // Stripe foi substituído pelo Asaas — ausência é o comportamento esperado
    connectivity.stripe = "disabled_legacy";
  }

  if (secrets.OPENAI_API_KEY) {
    connectivity.openai = await probe("https://api.openai.com/v1/models", {
      Authorization: `Bearer ${Deno.env.get("OPENAI_API_KEY")}`,
    });
  } else connectivity.openai = "not_configured";

  if (secrets.EVOLUTION_SERVER_URL) {
    connectivity.evolution = await probe(Deno.env.get("EVOLUTION_SERVER_URL")!, {});
  } else connectivity.evolution = "not_configured";

  connectivity.elevenlabs = secrets.ELEVENLABS_API_KEY ? "configured" : "not_configured";

  return json({
    checked_at: new Date().toISOString(),
    billing_provider: "asaas",
    asaas_environment: (Deno.env.get("ASAAS_ENVIRONMENT") ?? "sandbox").toLowerCase(),
    secrets,
    connectivity,
    functions: FUNCTIONS,
    table_online_payment_enabled:
      Deno.env.get("TABLE_ONLINE_PAYMENT_ENABLED") === "true",
  });
});
