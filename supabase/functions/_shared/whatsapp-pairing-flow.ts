/* eslint-disable @typescript-eslint/no-explicit-any -- untyped Evolution API JSON */
// Orchestration for QR pairing. Dependencies are injected so the flow can be
// tested with a simulated Evolution server (src/test/whatsapp-pairing-flow.test.ts).
import {
  expectedWebhookUrl, extractInstanceToken, extractQr, instanceBelongsToUnit,
  instanceNameForUnit, isLegacy, mapConnectionStatus, normalizeState, phoneFromOwner,
  QR_TTL_SECONDS, REQUIRED_WEBHOOK_EVENTS, isAllowedEvolutionTarget, shouldAutoEnableBot, webhookMatches,
  type EvolutionState,
} from "./whatsapp-pairing.ts";

export type PairingAction = "status" | "start" | "refresh" | "logout" | "adopt" | "switch";

export interface EvoResponse { status: number; body: any }
export interface PairingDeps {
  /** Calls Evolution. scope "global" uses the server key, "instance" the instance token. */
  evo(method: "GET" | "POST" | "DELETE", path: string, body: unknown, scope: "global" | { token: string }): Promise<EvoResponse>;
  getSettings(unitId: string): Promise<any | null>;
  /** Insert or update the unit's settings row with the given fields (never other units). */
  saveSettings(unitId: string, fields: Record<string, unknown>): Promise<any>;
  getCredential(unitId: string): Promise<{ instance_name: string; instance_token: string } | null>;
  saveCredential(unitId: string, instanceName: string, token: string): Promise<void>;
  newWebhookSecret(): string;
  supabaseUrl: string;
  configured: boolean;
  now(): Date;
  /** Hosts a manual (legacy) api_url may point to. Without it, manual connections are never called. */
  legacyAllowedHosts?: string[];
  /** Calls a manual Evolution server with that unit's own instance token (server-side only). */
  evoAt?(baseUrl: string, method: "GET" | "DELETE", path: string, token: string): Promise<EvoResponse>;
}

export interface PairingResult {
  http: number;
  body: {
    success: boolean;
    mode: "legacy" | "managed" | "none";
    configured: boolean;
    connection_status: string;
    bot_enabled: boolean;
    connected_phone: string | null;
    webhook_ok: boolean;
    qr?: string | null;
    qr_expires_in?: number;
    bot_auto_enabled?: boolean;
    /** Legacy unit whose instance is the unit's own deterministic one: may be adopted without re-pairing. */
    adoptable?: boolean;
    /** Legacy only: state above was read live from the manual instance. */
    live?: boolean;
    error?: string;
    code?: string;
  };
}

function base(settings: any, configured: boolean, unitId?: string) {
  return {
    adoptable: !!(unitId && isLegacy(settings) && instanceBelongsToUnit(unitId, settings?.instance_name)),
    success: true,
    mode: (settings ? (isLegacy(settings) ? "legacy" : (settings.provisioning_mode === "managed" ? "managed" : "none")) : "none") as "legacy" | "managed" | "none",
    configured,
    connection_status: settings?.connection_status ?? "unknown",
    bot_enabled: !!settings?.bot_enabled,
    connected_phone: settings?.connected_phone ?? null,
    webhook_ok: !!settings?.webhook_configured_at,
  };
}

async function readState(deps: PairingDeps, name: string, token: string): Promise<EvolutionState> {
  const r = await deps.evo("GET", `/instance/connectionState/${encodeURIComponent(name)}`, null, { token });
  if (r.status === 404) return "close";
  if (r.status >= 400) return "unknown";
  return normalizeState(r.body?.instance?.state ?? r.body?.state);
}

/** Strict check: only an explicit 2xx answer with state "close" counts as closed. */
async function confirmClosed(deps: PairingDeps, name: string, token: string): Promise<boolean> {
  const r = await deps.evo("GET", `/instance/connectionState/${encodeURIComponent(name)}`, null, { token });
  if (r.status < 200 || r.status >= 300) return false;
  const raw = r.body?.instance?.state ?? r.body?.state;
  return raw != null && normalizeState(raw) === "close";
}

async function readOwner(deps: PairingDeps, name: string): Promise<string | null> {
  const r = await deps.evo("GET", `/instance/fetchInstances?instanceName=${encodeURIComponent(name)}`, null, "global");
  if (r.status >= 400) return null;
  const list = Array.isArray(r.body) ? r.body : [r.body];
  const inst = list.find((i: any) => (i?.name ?? i?.instance?.instanceName) === name) ?? null;
  return phoneFromOwner(inst?.ownerJid ?? inst?.instance?.owner ?? inst?.number);
}

async function ensureWebhook(deps: PairingDeps, name: string, secret: string): Promise<boolean> {
  const url = expectedWebhookUrl(deps.supabaseUrl, secret);
  const found = await deps.evo("GET", `/webhook/find/${encodeURIComponent(name)}`, null, "global");
  if (found.status < 400 && webhookMatches(found.body, url)) return true;
  const set = await deps.evo("POST", `/webhook/set/${encodeURIComponent(name)}`, {
    webhook: { enabled: true, url, byEvents: false, base64: true, events: REQUIRED_WEBHOOK_EVENTS },
  }, "global");
  if (set.status >= 400) return false;
  const again = await deps.evo("GET", `/webhook/find/${encodeURIComponent(name)}`, null, "global");
  return again.status < 400 && webhookMatches(again.body, url);
}

/** Creates or reuses the unit's instance; returns its token. */
async function ensureInstance(deps: PairingDeps, unitId: string, name: string): Promise<{ token: string; qr: string | null } | { error: string }> {
  const cred = await deps.getCredential(unitId);
  if (cred && cred.instance_name === name) {
    const probe = await deps.evo("GET", `/instance/connectionState/${encodeURIComponent(name)}`, null, { token: cred.instance_token });
    if (probe.status !== 404) return { token: cred.instance_token, qr: null };
  }
  // Reuse an instance that exists on the server (e.g. a previous attempt saved nothing locally).
  const list = await deps.evo("GET", `/instance/fetchInstances?instanceName=${encodeURIComponent(name)}`, null, "global");
  if (list.status < 400) {
    const arr = Array.isArray(list.body) ? list.body : [list.body];
    const inst = arr.find((i: any) => (i?.name ?? i?.instance?.instanceName) === name);
    const token = inst ? extractInstanceToken(inst) : null;
    if (token) { await deps.saveCredential(unitId, name, token); return { token, qr: null }; }
  }
  const created = await deps.evo("POST", "/instance/create", {
    instanceName: name, integration: "WHATSAPP-BAILEYS", qrcode: true,
  }, "global");
  if (created.status >= 400) return { error: `Evolution recusou a criação (${created.status})` };
  const token = extractInstanceToken(created.body);
  if (!token) return { error: "Evolution não devolveu credencial da instância" };
  await deps.saveCredential(unitId, name, token);
  return { token, qr: extractQr(created.body).base64 };
}

export interface PairingOptions { confirm?: boolean }

export async function runPairingAction(deps: PairingDeps, action: PairingAction, unitId: string, opts: PairingOptions = {}): Promise<PairingResult> {
  let settings = await deps.getSettings(unitId);

  // Legacy (manual) units: never reprovisioned automatically; only explicit adopt/switch changes them.
  if (isLegacy(settings)) {
    const target = legacyTarget(deps, settings);
    if (action === "status") return { http: 200, body: await legacyLiveStatus(deps, unitId, settings, target) };
    if (action === "logout") return legacyLogout(deps, unitId, settings, target, !!opts.confirm);
    if (!deps.configured) {
      return { http: 503, body: { ...base(settings, false, unitId), success: false, code: "NOT_CONFIGURED",
        error: "Conexão por QR Code aguardando configuração do servidor." } };
    }
    if (action === "adopt") return adoptLegacy(deps, unitId, settings, !!opts.confirm);
    if (action === "switch") {
      if (!opts.confirm) {
        return { http: 400, body: { ...base(settings, true, unitId), success: false, code: "CONFIRM_REQUIRED",
          error: "Confirme a troca para continuar." } };
      }
      // Never pair a second number while the manual one is still answering.
      if (target && (await target.state()) === "open") {
        return { http: 409, body: { ...base(settings, true, unitId), success: false, code: "LEGACY_STILL_OPEN",
          connection_status: "connected", live: true,
          error: "O número atual ainda está conectado. Desconecte-o antes de conectar outro número." } };
      }
      // Keep a copy of the manual setup (no credentials); the old instance is never deleted.
      // A new webhook secret stops the old instance's webhook from being accepted for this unit.
      settings = await deps.saveSettings(unitId, {
        legacy_config: {
          api_url: settings.api_url, instance_name: settings.instance_name,
          connected_phone: settings.connected_phone ?? null, bot_enabled: !!settings.bot_enabled,
          saved_at: deps.now().toISOString(),
        },
        provisioning_mode: "managed", instance_name: instanceNameForUnit(unitId),
        connection_status: "unknown", bot_auto_enabled_at: null, bot_enabled: false,
        connected_phone: null, webhook_secret: deps.newWebhookSecret(), webhook_configured_at: null,
      });
      action = "start";
    } else {
      return { http: 409, body: { ...base(settings, deps.configured, unitId), success: false, code: "LEGACY_UNIT",
        error: "Esta unidade usa uma conexão configurada manualmente. Ela foi mantida sem alterações." } };
    }
  }
  if (action === "adopt" || action === "switch") {
    return { http: 409, body: { ...base(settings, deps.configured, unitId), success: false, code: "NOT_LEGACY",
      error: "Esta unidade já usa a conexão por QR Code." } };
  }

  if (!deps.configured) {
    return { http: action === "status" ? 200 : 503, body: { ...base(settings, false), success: action === "status",
      code: "NOT_CONFIGURED", error: action === "status" ? undefined : "Conexão por QR Code aguardando configuração do servidor." } };
  }

  const name = instanceNameForUnit(unitId);
  if (settings?.instance_name && !instanceBelongsToUnit(unitId, settings.instance_name)) {
    return { http: 409, body: { ...base(settings, true), success: false, code: "INSTANCE_MISMATCH",
      error: "A instância registrada não pertence a esta unidade." } };
  }

  if (action === "status") {
    if (!settings || settings.provisioning_mode !== "managed") return { http: 200, body: base(settings, true) };
    const cred = await deps.getCredential(unitId);
    if (!cred || cred.instance_name !== name) return { http: 200, body: base(settings, true) };
    const state = await readState(deps, name, cred.instance_token);
    return { http: 200, body: await finalizeState(deps, unitId, settings, name, state, null) };
  }

  if (action === "logout") {
    if (!settings || settings.provisioning_mode !== "managed") return { http: 200, body: base(settings, true) };
    const cred = await deps.getCredential(unitId);
    if (!cred || cred.instance_name !== name) {
      return { http: 409, body: { ...base(settings, true), success: false, code: "LOGOUT_UNCONFIRMED",
        error: "Não foi possível confirmar a desconexão: credencial da instância ausente. Nada foi alterado." } };
    }
    // The DELETE result alone is not trusted (it may fail when already closed, time out or be ambiguous).
    await deps.evo("DELETE", `/instance/logout/${encodeURIComponent(name)}`, null, { token: cred.instance_token });
    const closed = await confirmClosed(deps, name, cred.instance_token);
    if (!closed) {
      return { http: 502, body: { ...base(settings, true), success: false, code: "LOGOUT_UNCONFIRMED",
        error: "Não foi possível confirmar a desconexão na Evolution. O WhatsApp e o robô foram mantidos como estavam; tente novamente." } };
    }
    settings = await deps.saveSettings(unitId, { connection_status: "disconnected", bot_enabled: false });
    return { http: 200, body: base(settings, true) };
  }

  // start / refresh
  if (!settings) {
    settings = await deps.saveSettings(unitId, {
      provisioning_mode: "managed", instance_name: name, bot_enabled: false,
      webhook_secret: deps.newWebhookSecret(), connection_status: "unknown",
    });
  } else if (settings.provisioning_mode !== "managed" || settings.instance_name !== name) {
    // Unconfigured row (no own URL/token): adopt managed mode without touching robot preferences.
    settings = await deps.saveSettings(unitId, { provisioning_mode: "managed", instance_name: name });
  }
  if (!settings.webhook_secret || String(settings.webhook_secret).length < 32) {
    settings = await deps.saveSettings(unitId, { webhook_secret: deps.newWebhookSecret() });
  }

  const inst = await ensureInstance(deps, unitId, name);
  if ("error" in inst) {
    settings = await deps.saveSettings(unitId, { connection_status: "error" });
    return { http: 502, body: { ...base(settings, true), success: false, code: "EVOLUTION_ERROR", error: inst.error } };
  }

  const webhookOk = await ensureWebhook(deps, name, settings.webhook_secret);
  settings = await deps.saveSettings(unitId, { webhook_configured_at: webhookOk ? deps.now().toISOString() : null });

  let state = await readState(deps, name, inst.token);
  let qr: string | null = null;
  if (state !== "open") {
    qr = inst.qr;
    if (!qr || action === "refresh") {
      const c = await deps.evo("GET", `/instance/connect/${encodeURIComponent(name)}`, null, { token: inst.token });
      if (c.status < 400) {
        qr = extractQr(c.body).base64;
        const s2 = normalizeState(c.body?.instance?.state);
        if (s2 === "open") state = "open";
      }
    }
  }
  const body = await finalizeState(deps, unitId, settings, name, state, qr);
  return { http: 200, body };
}

/**
 * Adopts a manual unit into QR mode only when its instance is unequivocally the unit's own:
 * the deterministic name AND the instance exists on our Evolution server. No logout, no create.
 */
async function adoptLegacy(deps: PairingDeps, unitId: string, settings: any, confirm: boolean): Promise<PairingResult> {
  const name = instanceNameForUnit(unitId);
  if (settings.instance_name !== name) {
    return { http: 409, body: { ...base(settings, true, unitId), success: false, code: "NOT_OWNED",
      error: "A instância desta unidade é externa. Use \"Trocar para QR Code\" se quiser mudar." } };
  }
  if (!confirm) {
    return { http: 400, body: { ...base(settings, true, unitId), success: false, code: "CONFIRM_REQUIRED",
      error: "Confirme para continuar." } };
  }
  const list = await deps.evo("GET", `/instance/fetchInstances?instanceName=${encodeURIComponent(name)}`, null, "global");
  const arr = list.status < 400 ? (Array.isArray(list.body) ? list.body : [list.body]) : [];
  const inst = arr.find((i: any) => (i?.name ?? i?.instance?.instanceName) === name);
  const token = inst ? extractInstanceToken(inst) : null;
  if (!token) {
    return { http: 409, body: { ...base(settings, true, unitId), success: false, code: "NOT_OWNED",
      error: "Não encontramos essa instância no servidor do sistema. Nada foi alterado." } };
  }
  await deps.saveCredential(unitId, name, token);
  let s = await deps.saveSettings(unitId, {
    legacy_config: { api_url: settings.api_url, instance_name: settings.instance_name, saved_at: deps.now().toISOString() },
    provisioning_mode: "managed",
    // Already in use: never switch the robot on by itself after adoption.
    bot_auto_enabled_at: settings.bot_auto_enabled_at ?? deps.now().toISOString(),
  });
  if (!s.webhook_secret || String(s.webhook_secret).length < 32) {
    s = await deps.saveSettings(unitId, { webhook_secret: deps.newWebhookSecret() });
  }
  const webhookOk = await ensureWebhook(deps, name, s.webhook_secret);
  s = await deps.saveSettings(unitId, { webhook_configured_at: webhookOk ? deps.now().toISOString() : null });
  const state = await readState(deps, name, token);
  return { http: 200, body: await finalizeState(deps, unitId, s, name, state, null) };
}

async function finalizeState(deps: PairingDeps, unitId: string, settings: any, name: string, state: EvolutionState, qr: string | null) {
  const webhookOk = !!settings.webhook_configured_at;
  const fields: Record<string, unknown> = { connection_status: mapConnectionStatus(state, !!qr) };
  if (qr) fields.last_qr_at = deps.now().toISOString();
  let autoEnabled = false;
  if (state === "open") {
    const phone = await readOwner(deps, name);
    if (phone) fields.connected_phone = phone;
    if (settings.connection_status !== "connected") fields.connected_at = deps.now().toISOString();
    if (shouldAutoEnableBot(settings, state, webhookOk)) {
      fields.bot_enabled = true;
      fields.bot_auto_enabled_at = deps.now().toISOString();
      autoEnabled = true;
    }
  }
  const saved = await deps.saveSettings(unitId, fields);
  return { ...base(saved, true, unitId), qr, qr_expires_in: qr ? QR_TTL_SECONDS : undefined, bot_auto_enabled: autoEnabled };
}

interface LegacyTarget { state(): Promise<EvolutionState>; strictClosed(): Promise<boolean>; owner(): Promise<string | null>; logout(): Promise<void> }

/** Only a manual URL on an allowed Evolution host is ever called, with that unit's own token. */
function legacyTarget(deps: PairingDeps, settings: any): LegacyTarget | null {
  if (!deps.evoAt || !deps.legacyAllowedHosts) return null;
  if (!isAllowedEvolutionTarget(settings?.api_url, deps.legacyAllowedHosts)) return null;
  const baseUrl = String(settings.api_url).replace(/\/+$/, "");
  const name = encodeURIComponent(String(settings.instance_name));
  const token = String(settings.api_token);
  const call = (m: "GET" | "DELETE", p: string) => deps.evoAt!(baseUrl, m, p, token);
  return {
    async state() {
      const r = await call("GET", `/instance/connectionState/${name}`);
      if (r.status < 200 || r.status >= 300) return "unknown";
      return normalizeState(r.body?.instance?.state ?? r.body?.state);
    },
    async strictClosed() {
      const r = await call("GET", `/instance/connectionState/${name}`);
      if (r.status === 404) return true; // instance no longer exists on that server
      if (r.status < 200 || r.status >= 300) return false;
      const raw = r.body?.instance?.state ?? r.body?.state;
      return raw != null && normalizeState(raw) === "close";
    },
    async owner() {
      const r = await call("GET", `/instance/fetchInstances?instanceName=${name}`);
      if (r.status < 200 || r.status >= 300) return null;
      const list = Array.isArray(r.body) ? r.body : [r.body];
      const inst = list.find((i: any) => (i?.name ?? i?.instance?.instanceName) === settings.instance_name) ?? null;
      return phoneFromOwner(inst?.ownerJid ?? inst?.instance?.owner ?? inst?.number);
    },
    async logout() { await call("DELETE", `/instance/logout/${name}`); },
  };
}

/** Read-only: reports the manual instance's real state without writing anything. */
async function legacyLiveStatus(deps: PairingDeps, unitId: string, settings: any, target: LegacyTarget | null) {
  const b = base(settings, deps.configured, unitId);
  if (!target) return { ...b, live: false };
  const state = await target.state();
  if (state === "unknown") return { ...b, live: false };
  const phone = state === "open" ? await target.owner() : null;
  return { ...b, live: true, connection_status: mapConnectionStatus(state, false), connected_phone: phone ?? b.connected_phone };
}

async function legacyLogout(deps: PairingDeps, unitId: string, settings: any, target: LegacyTarget | null, confirm: boolean): Promise<PairingResult> {
  if (!target) {
    return { http: 409, body: { ...base(settings, deps.configured, unitId), success: false, code: "TARGET_NOT_ALLOWED",
      error: "Não é possível desconectar esta conexão manual por aqui. Nada foi alterado." } };
  }
  if (!confirm) {
    return { http: 409, body: { ...base(settings, deps.configured, unitId), success: false, code: "CONFIRM_REQUIRED",
      error: "Confirme a desconexão para continuar." } };
  }
  await target.logout();
  if (!(await target.strictClosed())) {
    return { http: 502, body: { ...base(settings, deps.configured, unitId), success: false, code: "LOGOUT_UNCONFIRMED",
      error: "Não foi possível confirmar a desconexão na Evolution. O WhatsApp e o robô foram mantidos como estavam; tente novamente." } };
  }
  const saved = await deps.saveSettings(unitId, { connection_status: "disconnected", bot_enabled: false });
  return { http: 200, body: { ...base(saved, deps.configured, unitId), live: true, connection_status: "disconnected", connected_phone: null } };
}
