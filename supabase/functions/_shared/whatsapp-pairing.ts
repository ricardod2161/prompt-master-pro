/* eslint-disable @typescript-eslint/no-explicit-any -- untyped Evolution API JSON */
// Pure helpers for QR Code pairing (no Deno/network imports, unit-tested in src/test).

export type ProvisioningMode = "legacy" | "managed";

export interface PairingSettings {
  provisioning_mode?: string | null;
  instance_name?: string | null;
  api_url?: string | null;
  api_token?: string | null;
  bot_auto_enabled_at?: string | null;
}

/** Deterministic, unit-scoped instance name. */
export function instanceNameForUnit(unitId: string): string {
  return `ros-${unitId.replace(/-/g, "").slice(0, 12).toLowerCase()}`;
}

/** A unit is legacy when it was configured manually (own URL/token) and never QR-paired. */
export function isLegacy(s: PairingSettings | null | undefined): boolean {
  if (!s) return false;
  if (s.provisioning_mode === "managed") return false;
  return !!(s.api_url && s.api_token && s.instance_name);
}

/** Managed units may only ever touch their own deterministic instance. */
export function instanceBelongsToUnit(unitId: string, instanceName: string | null | undefined): boolean {
  return !!instanceName && instanceName === instanceNameForUnit(unitId);
}

export type EvolutionState = "open" | "connecting" | "close" | "unknown";

export function normalizeState(raw: unknown): EvolutionState {
  const v = String(raw ?? "").toLowerCase();
  if (v === "open" || v === "connected") return "open";
  if (v === "connecting" || v === "qr" || v === "pending") return "connecting";
  if (v === "close" || v === "closed" || v === "disconnected" || v === "logout") return "close";
  return "unknown";
}

export function mapConnectionStatus(state: EvolutionState, hasQr: boolean):
  "connected" | "pending_qr" | "connecting" | "disconnected" | "unknown" {
  if (state === "open") return "connected";
  if (hasQr) return "pending_qr";
  if (state === "connecting") return "connecting";
  if (state === "close") return "disconnected";
  return "unknown";
}

/** Extracts digits of the linked number from ownerJid / number fields. */
export function phoneFromOwner(owner: unknown): string | null {
  if (typeof owner !== "string" || !owner) return null;
  const digits = owner.split("@")[0].split(":")[0].replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

/** Masks a number for logs / UI: 5584****9796 */
export function maskPhone(p: string | null | undefined): string {
  if (!p) return "";
  if (p.length <= 6) return "****";
  return `${p.slice(0, 4)}****${p.slice(-4)}`;
}

export const REQUIRED_WEBHOOK_EVENTS = ["MESSAGES_UPSERT", "MESSAGES_UPDATE", "CONNECTION_UPDATE"];

export function expectedWebhookUrl(supabaseUrl: string, secret: string): string {
  return `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/whatsapp-webhook/${secret}`;
}

/** Evolution's webhook/find answer matches what we configured. */
export function webhookMatches(found: any, expectedUrl: string): boolean {
  const w = found?.webhook ?? found;
  if (!w || w.enabled === false) return false;
  if (String(w.url ?? "") !== expectedUrl) return false;
  const events: string[] = Array.isArray(w.events) ? w.events.map((e: string) => String(e).toUpperCase()) : [];
  return events.includes("MESSAGES_UPSERT");
}

/** Bot is switched on automatically only once, for managed pairings, after session + webhook verified. */
export function shouldAutoEnableBot(
  s: PairingSettings | null | undefined,
  state: EvolutionState,
  webhookOk: boolean,
): boolean {
  if (!s || s.provisioning_mode !== "managed") return false;
  if (state !== "open" || !webhookOk) return false;
  return !s.bot_auto_enabled_at;
}

export function extractQr(body: any): { base64: string | null; code: string | null } {
  const src = body?.qrcode ?? body ?? {};
  let base64: string | null = typeof src.base64 === "string" && src.base64 ? src.base64 : null;
  if (base64 && !base64.startsWith("data:")) base64 = `data:image/png;base64,${base64}`;
  const code = typeof src.code === "string" && src.code ? src.code : null;
  return { base64, code };
}

export function extractInstanceToken(body: any): string | null {
  const h = body?.hash;
  if (typeof h === "string" && h) return h;
  if (h && typeof h.apikey === "string") return h.apikey;
  if (typeof body?.token === "string" && body.token) return body.token;
  if (typeof body?.instance?.token === "string") return body.instance.token;
  return null;
}

export const QR_TTL_SECONDS = 40;

/**
 * Destination check for a manual (legacy) Evolution URL before the server calls it:
 * http(s) only, no credentials in the URL, no localhost/private literals, and the host
 * must be one of the allowed Evolution hosts (our server's host plus an optional allowlist).
 */
export function isAllowedEvolutionTarget(apiUrl: unknown, allowedHosts: string[]): boolean {
  if (typeof apiUrl !== "string" || !apiUrl) return false;
  let u: URL;
  try { u = new URL(apiUrl); } catch { return false; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  if (u.username || u.password) return false;
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) return false;
  if (/^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return false;
  if (host.includes(":") || host.startsWith("[")) return false; // IPv6 literals
  const allowed = allowedHosts.map((h) => h.trim().toLowerCase()).filter(Boolean);
  return allowed.includes(host);
}
