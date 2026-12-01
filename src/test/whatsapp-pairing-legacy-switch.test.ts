/* eslint-disable @typescript-eslint/no-explicit-any -- simulated Evolution JSON */
import { describe, it, expect } from "vitest";
import { runPairingAction, type PairingDeps } from "../../supabase/functions/_shared/whatsapp-pairing-flow";
import { instanceNameForUnit, isAllowedEvolutionTarget } from "../../supabase/functions/_shared/whatsapp-pairing";

const UNIT = "44444444-4444-4444-4444-444444444444";
const OTHER = "55555555-5555-5555-5555-555555555555";
const SB = "https://example.supabase.co";
const MANUAL_URL = "https://evo.example";

/** Simulated managed server + simulated manual server. Test data only. */
function world(o: { legacyState?: string; legacyLogoutWorks?: boolean; legacyDown?: boolean; manualUrl?: string } = {}) {
  const settings = new Map<string, any>();
  const creds = new Map<string, any>();
  const managed = new Map<string, any>();
  const legacy = { state: o.legacyState ?? "open", owner: "5584911112222@s.whatsapp.net" };
  const legacyCalls: string[] = [];
  let seq = 0;
  const deps: PairingDeps = {
    configured: true, supabaseUrl: SB, now: () => new Date("2026-12-01T12:00:00Z"),
    newWebhookSecret: () => `sec${++seq}`.padEnd(40, "z"),
    legacyAllowedHosts: ["evo.example"],
    async evoAt(baseUrl, method, path, token) {
      legacyCalls.push(`${baseUrl} ${method} ${path}`);
      if (o.legacyDown) return { status: 599, body: null };
      if (token !== "manual-token") return { status: 401, body: null };
      if (path.startsWith("/instance/connectionState/")) return { status: 200, body: { instance: { state: legacy.state } } };
      if (path.startsWith("/instance/fetchInstances")) return { status: 200, body: [{ name: "zintra", ownerJid: legacy.owner }] };
      if (path.startsWith("/instance/logout/")) { if (o.legacyLogoutWorks !== false) legacy.state = "close"; return { status: 200, body: {} }; }
      return { status: 404, body: null };
    },
    async evo(method, path, body, scope) {
      const q = new URLSearchParams(path.split("?")[1] ?? "").get("instanceName");
      if (path.startsWith("/instance/fetchInstances")) { const i = managed.get(q!); return { status: 200, body: i ? [{ name: q, token: i.token, ownerJid: i.owner }] : [] }; }
      if (path === "/instance/create") { const n = (body as any).instanceName; managed.set(n, { token: `tok-${n}`, state: "connecting", owner: null, webhook: null }); return { status: 201, body: { hash: `tok-${n}`, qrcode: { base64: "QRNEW" } } }; }
      const i = managed.get(decodeURIComponent(path.split("/").pop()!));
      if (!i) return { status: 404, body: null };
      if (path.startsWith("/instance/connectionState")) return scope !== "global" && scope.token === i.token ? { status: 200, body: { instance: { state: i.state } } } : { status: 401, body: null };
      if (path.startsWith("/instance/connect/")) return { status: 200, body: { base64: "QRNEW2" } };
      if (path.startsWith("/webhook/set/")) { i.webhook = (body as any).webhook; return { status: 201, body: {} }; }
      if (path.startsWith("/webhook/find/")) return { status: 200, body: i.webhook };
      return { status: 404, body: null };
    },
    async getSettings(u) { return settings.get(u) ?? null; },
    async saveSettings(u, f) { const r = { unit_id: u, ...(settings.get(u) ?? {}), ...f }; settings.set(u, r); return r; },
    async getCredential(u) { return creds.get(u) ?? null; },
    async saveCredential(u, n, t) { creds.set(u, { instance_name: n, instance_token: t }); },
  };
  const manual = { api_url: o.manualUrl ?? MANUAL_URL, api_token: "manual-token", instance_name: "zintra", bot_enabled: true, connection_status: "unknown", webhook_secret: "old".padEnd(40, "o") };
  settings.set(UNIT, { unit_id: UNIT, ...manual });
  return { deps, settings, creds, managed, legacy, legacyCalls };
}

describe("manual connection: live state, disconnect and switching number", () => {
  it("status reads the real state of the manual instance (open) without writing", async () => {
    const w = world();
    const before = JSON.stringify(w.settings.get(UNIT));
    const r = await runPairingAction(w.deps, "status", UNIT);
    expect(r.body.mode).toBe("legacy");
    expect(r.body.live).toBe(true);
    expect(r.body.connection_status).toBe("connected");
    expect(r.body.connected_phone).toBe("5584911112222");
    expect(JSON.stringify(w.settings.get(UNIT))).toBe(before);
    expect(JSON.stringify(r.body)).not.toContain("manual-token");
  });

  it("destination not allowed: never called, falls back to stored state", async () => {
    const w = world({ manualUrl: "http://169.254.169.254" });
    const r = await runPairingAction(w.deps, "status", UNIT);
    expect(r.body.live).toBe(false);
    expect(w.legacyCalls).toHaveLength(0);
    const l = await runPairingAction(w.deps, "logout", UNIT, { confirm: true });
    expect(l.body.code).toBe("TARGET_NOT_ALLOWED");
    expect(w.settings.get(UNIT).bot_enabled).toBe(true);
  });

  it("disconnect needs confirmation", async () => {
    const w = world();
    const r = await runPairingAction(w.deps, "logout", UNIT);
    expect(r.body.code).toBe("CONFIRM_REQUIRED");
    expect(w.legacy.state).toBe("open");
    expect(w.settings.get(UNIT).bot_enabled).toBe(true);
  });

  it("disconnect: robot turns off only after Evolution confirms close", async () => {
    const w = world();
    const r = await runPairingAction(w.deps, "logout", UNIT, { confirm: true });
    expect(r.http).toBe(200);
    expect(r.body.connection_status).toBe("disconnected");
    expect(w.settings.get(UNIT).bot_enabled).toBe(false);
    expect(w.settings.get(UNIT).api_token).toBe("manual-token"); // manual config kept
  });

  it("failure: session still open after logout keeps everything unchanged", async () => {
    const w = world({ legacyLogoutWorks: false });
    const r = await runPairingAction(w.deps, "logout", UNIT, { confirm: true });
    expect(r.http).toBe(502);
    expect(r.body.code).toBe("LOGOUT_UNCONFIRMED");
    expect(w.settings.get(UNIT).bot_enabled).toBe(true);
    expect(w.settings.get(UNIT).connection_status).toBe("unknown");
  });

  it("failure: unreachable server keeps everything unchanged", async () => {
    const w = world({ legacyDown: true });
    const r = await runPairingAction(w.deps, "logout", UNIT, { confirm: true });
    expect(r.http).toBe(502);
    expect(w.settings.get(UNIT).bot_enabled).toBe(true);
  });

  it("switching number is refused while the old session is still open", async () => {
    const w = world();
    const r = await runPairingAction(w.deps, "switch", UNIT, { confirm: true });
    expect(r.http).toBe(409);
    expect(r.body.code).toBe("LEGACY_STILL_OPEN");
    expect(w.managed.size).toBe(0);
    expect(w.settings.get(UNIT).provisioning_mode).toBeUndefined();
  });

  it("after disconnect: QR for the new number, backup saved without credentials, new webhook secret, robot waits", async () => {
    const w = world();
    await runPairingAction(w.deps, "logout", UNIT, { confirm: true });
    const r = await runPairingAction(w.deps, "switch", UNIT, { confirm: true });
    expect(r.http).toBe(200);
    expect(r.body.mode).toBe("managed");
    expect(r.body.qr).toContain("QRNEW");
    expect(r.body.bot_enabled).toBe(false);
    const s = w.settings.get(UNIT);
    expect(s.legacy_config).toMatchObject({ api_url: MANUAL_URL, instance_name: "zintra" });
    expect(JSON.stringify(s.legacy_config)).not.toContain("manual-token");
    expect(s.webhook_secret).not.toBe("old".padEnd(40, "o"));
    const inst = w.managed.get(instanceNameForUnit(UNIT));
    expect(inst.webhook.url).toBe(`${SB}/functions/v1/whatsapp-webhook/${s.webhook_secret}`);
    // New number scans: robot switches on once session + webhook confirmed.
    inst.state = "open"; inst.owner = "5584933334444@s.whatsapp.net";
    const st = await runPairingAction(w.deps, "status", UNIT);
    expect(st.body.connection_status).toBe("connected");
    expect(st.body.connected_phone).toBe("5584933334444");
    expect(st.body.bot_auto_enabled).toBe(true);
  });

  it("isolation: switching one unit never touches another unit", async () => {
    const w = world({ legacyState: "close" });
    w.settings.set(OTHER, { unit_id: OTHER, api_url: MANUAL_URL, api_token: "other", instance_name: "other", bot_enabled: true });
    const snapshot = JSON.stringify(w.settings.get(OTHER));
    await runPairingAction(w.deps, "switch", UNIT, { confirm: true });
    expect(JSON.stringify(w.settings.get(OTHER))).toBe(snapshot);
    expect(w.creds.has(OTHER)).toBe(false);
    expect([...w.managed.keys()]).toEqual([instanceNameForUnit(UNIT)]);
  });

  it("allowed-destination rules", () => {
    expect(isAllowedEvolutionTarget("https://evo.example", ["evo.example"])).toBe(true);
    expect(isAllowedEvolutionTarget("https://other.example", ["evo.example"])).toBe(false);
    expect(isAllowedEvolutionTarget("https://u:p@evo.example", ["evo.example"])).toBe(false);
    expect(isAllowedEvolutionTarget("ftp://evo.example", ["evo.example"])).toBe(false);
    expect(isAllowedEvolutionTarget("http://localhost", ["localhost"])).toBe(false);
    expect(isAllowedEvolutionTarget("http://10.0.0.5", ["10.0.0.5"])).toBe(false);
  });
});
