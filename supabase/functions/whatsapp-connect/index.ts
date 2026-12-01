import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { createClient } from "npm:@supabase/supabase-js@2";
import { z } from "npm:zod@3";
import { runPairingAction, type PairingDeps } from "../_shared/whatsapp-pairing-flow.ts";

const Body = z.object({
  action: z.enum(["status", "start", "refresh", "logout", "adopt", "switch"]),
  confirm: z.boolean().optional(),
  unitId: z.string().uuid(),
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

function randomSecret(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { success: false, error: "Método não permitido" });

  let raw: unknown;
  try { raw = await req.json(); } catch { return json(400, { success: false, error: "JSON inválido" }); }
  const parsed = Body.safeParse(raw);
  if (!parsed.success) return json(400, { success: false, error: parsed.error.flatten().fieldErrors });
  const { action, unitId, confirm } = parsed.data;

  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json(401, { success: false, error: "Não autorizado" });

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(supabaseUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: userData, error: userErr } = await admin.auth.getUser(auth.slice(7));
  if (userErr || !userData?.user) return json(401, { success: false, error: "Sessão inválida" });
  const userId = userData.user.id;


  // Administrative permission on the selected unit (same rule as the settings RLS).
  const [{ data: isDev }, { data: hasAccess }, { data: roles }] = await Promise.all([
    admin.rpc("is_developer", { _user_id: userId }),
    admin.rpc("has_unit_access", { _user_id: userId, _unit_id: unitId }),
    admin.from("user_roles").select("role").eq("user_id", userId),
  ]);
  const isAdmin = (roles ?? []).some((r: { role: string }) => r.role === "admin" || r.role === "manager");
  if (!isDev && !(hasAccess && isAdmin)) return json(403, { success: false, code: "FORBIDDEN", error: "Somente o administrador ou gerente da unidade pode gerenciar o WhatsApp." });

  if (action !== "status") {
    const { data: allowed } = await admin.rpc("hit_rate_limit", {
      _bucket: "whatsapp-connect", _key: unitId, _limit: 15, _window_seconds: 300,
    });
    if (allowed === false) return json(429, { success: false, error: "Muitas tentativas. Aguarde alguns minutos." });
  }

  const evoUrl = (Deno.env.get("EVOLUTION_SERVER_URL") ?? "").replace(/\/+$/, "");
  const evoKey = Deno.env.get("EVOLUTION_SERVER_API_KEY") ?? "";

  let evoHost = "";
  try { evoHost = evoUrl ? new URL(evoUrl).hostname : ""; } catch { /* not configured */ }
  const extraHosts = (Deno.env.get("EVOLUTION_ALLOWED_HOSTS") ?? "").split(",").map((h) => h.trim()).filter(Boolean);

  const deps: PairingDeps = {
    legacyAllowedHosts: [evoHost, ...extraHosts].filter(Boolean),
    async evoAt(baseUrl, method, path, token) {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 15000);
      try {
        // redirect: "manual" keeps the call on the allowed host.
        const r = await fetch(`${baseUrl}${path}`, { method, headers: { apikey: token }, signal: ctrl.signal, redirect: "manual" });
        let parsedBody: unknown = null;
        try { parsedBody = await r.json(); } catch { /* ignore */ }
        return { status: r.status, body: parsedBody };
      } catch (_e) {
        console.warn("[whatsapp-connect] manual Evolution unreachable");
        return { status: 599, body: null };
      } finally { clearTimeout(t); }
    },
    configured: /^https?:\/\//.test(evoUrl) && evoKey.length > 0,
    supabaseUrl,
    now: () => new Date(),
    newWebhookSecret: randomSecret,
    async evo(method, path, body, scope) {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 15000);
      try {
        const r = await fetch(`${evoUrl}${path}`, {
          method,
          headers: { "Content-Type": "application/json", apikey: scope === "global" ? evoKey : scope.token },
          body: body == null ? undefined : JSON.stringify(body),
          signal: ctrl.signal,
        });
        let parsedBody: unknown = null;
        try { parsedBody = await r.json(); } catch { /* ignore */ }
        return { status: r.status, body: parsedBody };
      } catch (_e) {
        console.warn(`[whatsapp-connect] Evolution unreachable path=${path.split("/")[1] ?? ""}`);
        return { status: 599, body: null };
      } finally { clearTimeout(t); }
    },
    async getSettings(id) {
      const { data } = await admin.from("whatsapp_settings").select("*").eq("unit_id", id).maybeSingle();
      return data;
    },
    async saveSettings(id, fields) {
      const { data: existing } = await admin.from("whatsapp_settings").select("id").eq("unit_id", id).maybeSingle();
      const q = existing
        ? admin.from("whatsapp_settings").update(fields).eq("unit_id", id).select("*").single()
        : admin.from("whatsapp_settings").insert({ unit_id: id, ...fields }).select("*").single();
      const { data, error } = await q;
      if (error) throw new Error("settings_save_failed");
      return data;
    },
    async getCredential(id) {
      const { data } = await admin.from("whatsapp_instance_credentials")
        .select("instance_name, instance_token").eq("unit_id", id).maybeSingle();
      return data;
    },
    async saveCredential(id, name, token) {
      const { error } = await admin.from("whatsapp_instance_credentials").upsert({
        unit_id: id, instance_name: name, instance_token: token, updated_at: new Date().toISOString(),
      }, { onConflict: "unit_id" });
      if (error) throw new Error("credential_save_failed");
    },
  };

  try {
    const result = await runPairingAction(deps, action, unitId, { confirm });
    console.log(`[whatsapp-connect] action=${action} http=${result.http} status=${result.body.connection_status}`);
    return json(result.http, result.body);
  } catch (e) {
    console.error(`[whatsapp-connect] failed action=${action} reason=${e instanceof Error ? e.message : "unknown"}`);
    return json(500, { success: false, error: "Falha ao processar a conexão" });
  }
});
