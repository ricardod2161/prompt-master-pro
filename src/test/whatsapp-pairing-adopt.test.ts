/* eslint-disable @typescript-eslint/no-explicit-any -- untyped Evolution API JSON */
import { describe, it, expect } from "vitest";
import { runPairingAction, type PairingDeps } from "../../supabase/functions/_shared/whatsapp-pairing-flow";
import { instanceNameForUnit } from "../../supabase/functions/_shared/whatsapp-pairing";

const UNIT = "33333333-3333-3333-3333-333333333333";
const OWN = instanceNameForUnit(UNIT);

/** Minimal simulated Evolution server (test data only, no real credentials). */
function world(instance: string | null, state = "open") {
  const settings = new Map<string, any>();
  const creds = new Map<string, any>();
  const calls: string[] = [];
  const insts = new Map<string, any>();
  if (instance) insts.set(instance, { token: `tok-${instance}`, state, webhook: null, owner: "5584900000000@s.whatsapp.net" });
  const deps: PairingDeps = {
    configured: true, supabaseUrl: "https://example.supabase.co", now: () => new Date("2026-12-01T12:00:00Z"),
    newWebhookSecret: () => "x".repeat(40),
    async evo(method, path, body) {
      calls.push(`${method} ${path}`);
      const q = new URLSearchParams(path.split("?")[1] ?? "").get("instanceName");
      if (path.startsWith("/instance/fetchInstances")) { const i = insts.get(q!); return { status: 200, body: i ? [{ name: q, token: i.token, ownerJid: i.owner }] : [] }; }
      if (path === "/instance/create") { insts.set((body as any).instanceName, { token: "tok-new", state: "connecting", webhook: null }); return { status: 201, body: { hash: "tok-new", qrcode: { base64: "QR" } } }; }
      const i = insts.get(decodeURIComponent(path.split("/").pop()!));
      if (!i) return { status: 404, body: null };
      if (path.startsWith("/instance/connectionState")) return { status: 200, body: { instance: { state: i.state } } };
      if (path.startsWith("/instance/connect/")) return { status: 200, body: { base64: "QR" } };
      if (path.startsWith("/webhook/set/")) { i.webhook = (body as any).webhook; return { status: 201, body: {} }; }
      if (path.startsWith("/webhook/find/")) return { status: 200, body: i.webhook };
      if (path.startsWith("/instance/logout/")) { i.state = "close"; return { status: 200, body: {} }; }
      return { status: 404, body: null };
    },
    async getSettings(u) { return settings.get(u) ?? null; },
    async saveSettings(u, f) { const r = { unit_id: u, ...(settings.get(u) ?? {}), ...f }; settings.set(u, r); return r; },
    async getCredential(u) { return creds.get(u) ?? null; },
    async saveCredential(u, n, t) { creds.set(u, { instance_name: n, instance_token: t }); },
  };
  return { deps, settings, creds, calls };
}
const manual = (name: string) => ({ api_url: "https://evo.example", api_token: "manual", instance_name: name, bot_enabled: true, connection_status: "unknown" });
const noDestructive = (calls: string[]) => calls.filter((c) => c.includes("/logout/") || c.includes("/instance/create") || c.startsWith("DELETE"));

describe("adopting existing manual connections", () => {
  it("own ros- instance on our server: adoptable, adopt needs confirmation, then managed with no logout/create", async () => {
    const w = world(OWN);
    w.settings.set(UNIT, manual(OWN));
    const st = await runPairingAction(w.deps, "status", UNIT);
    expect(st.body.mode).toBe("legacy");
    expect(st.body.adoptable).toBe(true);
    const noConfirm = await runPairingAction(w.deps, "adopt", UNIT);
    expect(noConfirm.body.code).toBe("CONFIRM_REQUIRED");
    expect(w.settings.get(UNIT).provisioning_mode).toBeUndefined();
    const r = await runPairingAction(w.deps, "adopt", UNIT, { confirm: true });
    expect(r.http).toBe(200);
    expect(r.body.mode).toBe("managed");
    expect(r.body.connection_status).toBe("connected");
    expect(r.body.bot_enabled).toBe(true);
    expect(r.body.bot_auto_enabled).toBe(false);
    expect(w.settings.get(UNIT).legacy_config.instance_name).toBe(OWN);
    expect(noDestructive(w.calls)).toEqual([]);
  });

  it("external manual instance is not adoptable and adopt changes nothing", async () => {
    const w = world("santo-antonio");
    w.settings.set(UNIT, manual("santo-antonio"));
    expect((await runPairingAction(w.deps, "status", UNIT)).body.adoptable).toBe(false);
    const r = await runPairingAction(w.deps, "adopt", UNIT, { confirm: true });
    expect(r.body.code).toBe("NOT_OWNED");
    expect(w.settings.get(UNIT).provisioning_mode).toBeUndefined();
    expect(w.creds.size).toBe(0);
  });

  it("ros- name that is not on our server is not adopted", async () => {
    const w = world(null);
    w.settings.set(UNIT, manual(OWN));
    const r = await runPairingAction(w.deps, "adopt", UNIT, { confirm: true });
    expect(r.body.code).toBe("NOT_OWNED");
    expect(w.creds.size).toBe(0);
  });

  it("switch from external requires confirmation, preserves old config and never touches the old instance", async () => {
    const w = world("santo-antonio");
    w.settings.set(UNIT, manual("santo-antonio"));
    expect((await runPairingAction(w.deps, "switch", UNIT)).body.code).toBe("CONFIRM_REQUIRED");
    expect(w.calls).toEqual([]);
    const r = await runPairingAction(w.deps, "switch", UNIT, { confirm: true });
    expect(r.http).toBe(200);
    expect(r.body.qr).toBeTruthy();
    expect(w.settings.get(UNIT).legacy_config.instance_name).toBe("santo-antonio");
    expect(w.calls.some((c) => c.includes("santo-antonio"))).toBe(false);
  });

  it("adopt/switch on a managed unit is refused", async () => {
    const w = world(null);
    await runPairingAction(w.deps, "start", UNIT);
    expect((await runPairingAction(w.deps, "adopt", UNIT, { confirm: true })).body.code).toBe("NOT_LEGACY");
  });
});
