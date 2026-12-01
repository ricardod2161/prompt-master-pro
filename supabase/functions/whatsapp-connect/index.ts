// Conexão do WhatsApp por QR Code, gerenciada pelo servidor Evolution do RestaurantOS.
// Ações: start | status | refresh | logout. Só admin/manager da unidade (ou developer).
// A chave global da Evolution (EVOLUTION_SERVER_API_KEY) nunca sai desta função.
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { z } from "npm:zod@3.23.8";

const BodySchema = z.object({
  action: z.enum(["start", "status", "refresh", "logout"]),
  unitId: z.string().uuid(),
  migrateLegacy: z.boolean().optional(),
});

const EVENTS = ["MESSAGES_UPSERT", "MESSAGES_UPDATE", "CONNECTION_UPDATE"];
const TIMEOUT_MS = 15_000;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const clean = (s: string) => s.replace(/\/+$/, "");
const digits = (s: unknown) => String(s ?? "").split("@")[0].split(":")[0].replace(/\D/g, "");
const maskPhone = (p: string) => (p.length > 4 ? `${"*".repeat(p.length - 4)}${p.slice(-4)}` : p);

async function evo(base: string, key: string, method: string, path: string, body?: unknown) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${clean(base)}${path}`, {
      method,
      headers: { apikey: key, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: ac.signal,
    });
    const text = await res.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text.slice(0, 300) }; }
    return { ok: res.ok, status: res.status, data };
  } catch (e) {
    return { ok: false, status: 0, data: { error: e instanceof Error ? e.name : "fetch_failed" } };
  } finally {
    clearTimeout(t);
  }
}

function sanitizeErr(r: { status: number; data: any }) {
  const msg = r.data?.response?.message ?? r.data?.message ?? r.data?.error ?? "";
  return `Evolution respondeu ${r.status || "sem resposta"}${msg ? `: ${String(JSON.stringify(msg)).slice(0, 200)}` : ""}`;
}

function extractQr(d: any): string | null {
  const b = d?.base64 ?? d?.qrcode?.base64 ?? null;
  return typeof b === "string" && b.length > 50 ? b : null;
}

async function authorize(req: Request, admin: SupabaseClient, unitId: string) {
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return { error: json({ error: "Não autorizado" }, 401) };
  const { data: u, error } = await admin.auth.getUser(auth.slice(7));
  if (error || !u?.user) return { error: json({ error: "Sessão inválida" }, 401) };
  const uid = u.user.id;
  const [{ data: dev }, { data: access }, { data: isAdmin }, { data: isManager }] = await Promise.all([
    admin.rpc("is_developer", { _user_id: uid }),
    admin.rpc("has_unit_access", { _user_id: uid, _unit_id: unitId }),
    admin.rpc("has_role", { _user_id: uid, _role: "admin" }),
    admin.rpc("has_role", { _user_id: uid, _role: "manager" }),
  ]);
  if (!dev && !(access && (isAdmin || isManager))) {
    return { error: json({ error: "Sem permissão para esta unidade" }, 403) };
  }
  return { uid };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  let raw: unknown;
  try { raw = await req.json(); } catch { return json({ error: "JSON inválido" }, 400); }
  const parsed = BodySchema.safeParse(raw);
  if (!parsed.success) return json({ error: parsed.error.flatten().fieldErrors }, 400);
  const { action, unitId, migrateLegacy } = parsed.data;

  const authz = await authorize(req, admin, unitId);
  if ("error" in authz) return authz.error;

  const SERVER_URL = Deno.env.get("EVOLUTION_SERVER_URL") ?? "";
  const SERVER_KEY = Deno.env.get("EVOLUTION_SERVER_API_KEY") ?? "";
  const serverConfigured = SERVER_URL.length > 0 && SERVER_KEY.length > 0;

  const { data: existing } = await admin
    .from("whatsapp_settings")
    .select("*")
    .eq("unit_id", unitId)
    .maybeSingle();

  const isLegacy =
    !!existing &&
    existing.provisioning_mode === "legacy" &&
    !!existing.api_url && !!existing.api_token && !!existing.instance_name;

  const view = (s: any, extra: Record<string, unknown> = {}) => ({
    mode: s?.provisioning_mode ?? "managed",
    legacy: s?.provisioning_mode === "legacy" && !!s?.instance_name,
    status: s?.connection_status ?? "unknown",
    phone: s?.connected_phone ?? null,
    connectedAt: s?.connected_at ?? null,
    instanceName: s?.instance_name ?? null,
    webhookOk: !!s?.webhook_configured_at,
    botEnabled: !!s?.bot_enabled,
    serverConfigured,
    ...extra,
  });

  // ---------- Conexões legadas (configuradas manualmente) ----------
  if (isLegacy && !(action === "start" && migrateLegacy)) {
    if (action !== "status") {
      return json(view(existing, { error: "Conexão manual: use a instância existente ou migre com confirmação." }), 409);
    }
    const st = await evo(existing.api_url!, existing.api_token!, "GET", `/instance/connectionState/${existing.instance_name}`);
    const state = st.data?.instance?.state ?? st.data?.state ?? null;
    let phone = existing.connected_phone;
    if (state === "open") {
      const fi = await evo(existing.api_url!, existing.api_token!, "GET", `/instance/fetchInstances?instanceName=${encodeURIComponent(existing.instance_name!)}`);
      const inst = Array.isArray(fi.data) ? fi.data[0] : fi.data;
      const p = digits(inst?.ownerJid ?? inst?.instance?.owner ?? inst?.owner);
      if (p) phone = p;
    }
    const status = state === "open" ? "connected" : st.ok ? "disconnected" : "error";
    await admin.from("whatsapp_settings")
      .update({ connection_status: status, connected_phone: phone })
      .eq("id", existing.id);
    return json(view({ ...existing, connection_status: status, connected_phone: phone }));
  }

  if (!serverConfigured) {
    return json(view(existing, { error: "Servidor Evolution do RestaurantOS não configurado." }), 503);
  }

  // Limite de geração de QR por unidade
  if (action === "start" || action === "refresh") {
    const { data: allowed } = await admin.rpc("hit_rate_limit", {
      _bucket: "wa_connect_qr", _key: unitId, _limit: 10, _window_seconds: 300,
    });
    if (allowed === false) return json({ error: "Muitas tentativas. Aguarde alguns minutos." }, 429);
  }

  // ---------- Garante a linha da unidade (idempotente) ----------
  let settings = existing;
  const instanceName = `ros-${unitId.replace(/-/g, "").slice(0, 12)}`;
  if (!settings) {
    const { data, error } = await admin.from("whatsapp_settings")
      .upsert({ unit_id: unitId, provisioning_mode: "managed", instance_name: instanceName, bot_enabled: false },
        { onConflict: "unit_id" })
      .select("*").single();
    if (error) return json({ error: "Não foi possível preparar a unidade" }, 500);
    settings = data;
  } else if (settings.provisioning_mode !== "managed") {
    // Migração explícita (ou unidade sem configuração completa). Instância antiga não é apagada.
    const legacy_config = settings.instance_name || settings.api_url
      ? { api_url: settings.api_url, instance_name: settings.instance_name, api_token: settings.api_token, saved_at: new Date().toISOString() }
      : settings.legacy_config;
    const { data, error } = await admin.from("whatsapp_settings")
      .update({
        provisioning_mode: "managed", instance_name: instanceName, api_url: null, api_token: null,
        legacy_config, bot_enabled: false, connection_status: "unknown", connected_phone: null,
        connected_at: null, webhook_configured_at: null, bot_auto_enabled_at: null, connection_event_at: null,
      })
      .eq("id", settings.id).select("*").single();
    if (error) return json({ error: "Não foi possível migrar a configuração" }, 500);
    settings = data;
  }

  const name = settings.instance_name ?? instanceName;
  const webhookUrl = `${SUPABASE_URL}/functions/v1/whatsapp-webhook/${settings.webhook_secret}`;
  const save = async (patch: Record<string, unknown>) => {
    const { data } = await admin.from("whatsapp_settings").update(patch).eq("id", settings!.id).select("*").single();
    if (data) settings = data;
  };

  const ensureWebhook = async () => {
    const set = await evo(SERVER_URL, SERVER_KEY, "POST", `/webhook/set/${name}`, {
      webhook: { enabled: true, url: webhookUrl, events: EVENTS, byEvents: false, base64: true },
    });
    if (!set.ok) return false;
    const found = await evo(SERVER_URL, SERVER_KEY, "GET", `/webhook/find/${name}`);
    const ok = found.ok && found.data?.url === webhookUrl && found.data?.enabled !== false;
    await save({ webhook_configured_at: ok ? new Date().toISOString() : null });
    return ok;
  };

  if (action === "logout") {
    const r = await evo(SERVER_URL, SERVER_KEY, "DELETE", `/instance/logout/${name}`);
    await save({ connection_status: "disconnected", bot_enabled: false, connected_phone: null, connected_at: null, bot_auto_enabled_at: null, connection_event_at: null });
    return json(view(settings, { providerOk: r.ok }));
  }

  if (action === "start" || action === "refresh") {
    // Reaproveita a instância se já existir no servidor
    const fi = await evo(SERVER_URL, SERVER_KEY, "GET", `/instance/fetchInstances?instanceName=${encodeURIComponent(name)}`);
    const found = Array.isArray(fi.data) ? fi.data.find((i: any) => (i?.name ?? i?.instance?.instanceName) === name) : null;
    let qr: string | null = null;
    let token: string | null = found?.token ?? found?.instance?.token ?? settings.api_token ?? null;

    if (!found) {
      const cr = await evo(SERVER_URL, SERVER_KEY, "POST", "/instance/create", {
        instanceName: name, integration: "WHATSAPP-BAILEYS", qrcode: true,
        webhook: { enabled: true, url: webhookUrl, events: EVENTS, byEvents: false, base64: true },
      });
      if (!cr.ok) {
        await save({ connection_status: "error" });
        return json(view(settings, { error: sanitizeErr(cr) }), 502);
      }
      token = typeof cr.data?.hash === "string" ? cr.data.hash : cr.data?.hash?.apikey ?? token;
      qr = extractQr(cr.data);
    } else if ((found.connectionStatus ?? found.instance?.state) === "open") {
      await ensureWebhook();
      await save({ api_url: clean(SERVER_URL), api_token: token });
      return await finalize();
    }

    await save({ api_url: clean(SERVER_URL), api_token: token });
    const hookOk = await ensureWebhook();
    if (!qr) {
      const cn = await evo(SERVER_URL, SERVER_KEY, "GET", `/instance/connect/${name}`);
      if (!cn.ok) {
        await save({ connection_status: "error" });
        return json(view(settings, { error: sanitizeErr(cn) }), 502);
      }
      qr = extractQr(cn.data);
    }
    await save({ connection_status: "pending_qr", last_qr_at: new Date().toISOString(), connection_event_at: null });
    console.log(`[WA-CONNECT] QR emitido unit=${unitId.slice(0, 8)} webhook=${hookOk}`);
    return json(view(settings, { qr, qrExpiresInSec: 40 }));
  }

  // action === "status"
  return await finalize();

  async function finalize() {
    const st = await evo(SERVER_URL, SERVER_KEY, "GET", `/instance/connectionState/${name}`);
    const state = st.data?.instance?.state ?? st.data?.state ?? null;
    if (state !== "open") {
      const status = settings!.connection_status === "pending_qr" ? "pending_qr" : st.ok ? "disconnected" : "error";
      if (status !== settings!.connection_status) await save({ connection_status: status });
      return json(view(settings));
    }
    // Sessão aberta: exige webhook conferido e evento de conexão recebido
    const hookOk = settings!.webhook_configured_at ? true : await ensureWebhook();
    const eventOk = !!settings!.connection_event_at;
    const fi = await evo(SERVER_URL, SERVER_KEY, "GET", `/instance/fetchInstances?instanceName=${encodeURIComponent(name)}`);
    const inst = Array.isArray(fi.data) ? fi.data.find((i: any) => (i?.name ?? i?.instance?.instanceName) === name) : null;
    const phone = digits(inst?.ownerJid ?? inst?.instance?.owner) || settings!.connected_phone;

    if (!hookOk || !eventOk) {
      return json(view(settings, { waiting: !hookOk ? "webhook" : "connection_event", phone }));
    }
    const patch: Record<string, unknown> = {
      connection_status: "connected",
      connected_phone: phone,
      connected_at: settings!.connected_at ?? new Date().toISOString(),
    };
    if (!settings!.bot_auto_enabled_at) {
      patch.bot_enabled = true;
      patch.bot_auto_enabled_at = new Date().toISOString();
    }
    await save(patch);
    console.log(`[WA-CONNECT] Conectado unit=${unitId.slice(0, 8)} phone=${maskPhone(phone ?? "")}`);
    return json(view(settings));
  }
});
