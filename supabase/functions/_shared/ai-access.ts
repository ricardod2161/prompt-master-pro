import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

/** Só dono/gerente (ou developer), com limite por usuário. Retorna null se liberado. */
export async function denyAiTool(userId: string, bucket: string, cors: Record<string, string>, limit = 30) {
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const reply = (error: string, status: number) =>
    new Response(JSON.stringify({ error }), { status, headers: { ...cors, "Content-Type": "application/json" } });
  const { data: allowed, error } = await admin.rpc("can_use_ai_tools", { _user_id: userId });
  if (error || allowed !== true) return reply("Sem permissão para usar esta ferramenta de IA.", 403);
  const { data: within, error: rateErr } = await admin.rpc("hit_rate_limit", {
    _bucket: bucket, _key: userId, _limit: limit, _window_seconds: 3600,
  });
  if (rateErr || within === false) return reply("Limite de uso de IA atingido. Tente mais tarde.", 429);
  return null;
}
