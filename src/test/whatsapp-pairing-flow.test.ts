/* eslint-disable @typescript-eslint/no-explicit-any -- untyped Evolution API JSON */
import { describe, it, expect } from "vitest";
import { runPairingAction, type PairingDeps } from "../../supabase/functions/_shared/whatsapp-pairing-flow";
import { instanceNameForUnit, phoneFromOwner, shouldAutoEnableBot } from "../../supabase/functions/_shared/whatsapp-pairing";

const UNIT_A = "11111111-1111-1111-1111-111111111111";
const UNIT_B = "22222222-2222-2222-2222-222222222222";
const SB = "https://example.supabase.co";

/** Simulated Evolution server + in-memory store (test data only). */
function world(opts: { configured?: boolean } = {}) {
  const instances = new Map<string, { token: string; state: string; owner: string | null; webhook: any; qrCount: number }>();
  const settings = new Map<string, any>();
  const creds = new Map<string, any>();
  const calls: string[] = [];
  let seq = 0;
  const deps: PairingDeps = {
    configured: opts.configured ?? true,
    supabaseUrl: SB,
    now: () => new Date("2026-12-01T12:00:00Z"),
    newWebhookSecret: () => "s".repeat(31) + String(++seq),
    async evo(method, path, body, scope) {
      calls.push(`${method} ${path}`);
      const name = decodeURIComponent(path.split("/").pop()!.split("?")[0].replace(/^fetchInstances$/, ""));
      const qName = new URLSearchParams(path.split("?")[1] ?? "").get("instanceName");
      if (path.startsWith("/instance/fetchInstances")) {
        const i = instances.get(qName!);
        return { status: 200, body: i ? [{ name: qName, token: i.token, ownerJid: i.owner }] : [] };
      }
      if (path === "/instance/create") {
        const n = (body as any).instanceName;
        if (instances.has(n)) return { status: 403, body: { error: "exists" } };
        instances.set(n, { token: `tok-${n}`, state: "connecting", owner: null, webhook: null, qrCount: 1 });
        return { status: 201, body: { instance: { instanceName: n }, hash: `tok-${n}`, qrcode: { base64: "QR1" } } };
      }
      const inst = instances.get(name);
      if (!inst) return { status: 404, body: null };
      const instanceAuth = scope !== "global" && scope.token === inst.token;
      if (path.startsWith("/instance/connectionState")) {
        if (!instanceAuth) return { status: 401, body: null };
        return { status: 200, body: { instance: { state: inst.state } } };
      }
      if (path.startsWith("/instance/connect/")) {
        if (!instanceAuth) return { status: 401, body: null };
        inst.qrCount++;
        return { status: 200, body: { base64: `QR${inst.qrCount}` } };
      }
      if (path.startsWith("/instance/logout/")) { inst.state = "close"; inst.owner = null; return { status: 200, body: {} }; }
      if (path.startsWith("/webhook/set/")) { inst.webhook = (body as any).webhook; return { status: 201, body: {} }; }
      if (path.startsWith("/webhook/find/")) return { status: 200, body: inst.webhook };
      return { status: 404, body: null };
    },
    async getSettings(u) { return settings.get(u) ?? null; },
    async saveSettings(u, f) { const row = { unit_id: u, bot_enabled: false, connection_status: "unknown", ...(settings.get(u) ?? {}), ...f }; settings.set(u, row); return row; },
    async getCredential(u) { return creds.get(u) ?? null; },
    async saveCredential(u, n, t) { creds.set(u, { instance_name: n, instance_token: t }); },
  };
  return { deps, instances, settings, creds, calls };
}

describe("QR pairing — simulated Evolution", () => {
  it("not configured: shows pending configuration and creates nothing", async () => {
    const w = world({ configured: false });
    const s = await runPairingAction(w.deps, "status", UNIT_A);
    expect(s.body.configured).toBe(false);
    const r = await runPairingAction(w.deps, "start", UNIT_A);
    expect(r.http).toBe(503);
    expect(r.body.code).toBe("NOT_CONFIGURED");
    expect(w.calls).toHaveLength(0);
  });

  it("start creates one instance, configures authenticated webhook and returns QR; bot stays off", async () => {
    const w = world();
    const r = await runPairingAction(w.deps, "start", UNIT_A);
    expect(r.http).toBe(200);
    expect(r.body.qr).toContain("QR1");
    expect(r.body.connection_status).toBe("pending_qr");
    expect(r.body.bot_enabled).toBe(false);
    const inst = w.instances.get(instanceNameForUnit(UNIT_A))!;
    expect(inst.webhook.url).toBe(`${SB}/functions/v1/whatsapp-webhook/${w.settings.get(UNIT_A).webhook_secret}`);
    expect(JSON.stringify(r.body)).not.toContain("tok-");
  });

  it("repeat start is idempotent (no second create)", async () => {
    const w = world();
    await runPairingAction(w.deps, "start", UNIT_A);
    await runPairingAction(w.deps, "start", UNIT_A);
    expect(w.calls.filter((c) => c === "POST /instance/create")).toHaveLength(1);
    expect(w.instances.size).toBe(1);
  });

  it("reuses an instance left on the server when local credential was lost", async () => {
    const w = world();
    await runPairingAction(w.deps, "start", UNIT_A);
    w.creds.clear();
    const r = await runPairingAction(w.deps, "start", UNIT_A);
    expect(r.http).toBe(200);
    expect(w.calls.filter((c) => c === "POST /instance/create")).toHaveLength(1);
    expect(w.creds.get(UNIT_A).instance_token).toBe(`tok-${instanceNameForUnit(UNIT_A)}`);
  });

  it("expired QR: refresh issues a new code", async () => {
    const w = world();
    const a = await runPairingAction(w.deps, "start", UNIT_A);
    const b = await runPairingAction(w.deps, "refresh", UNIT_A);
    expect(b.body.qr).toBeTruthy();
    expect(b.body.qr).not.toBe(a.body.qr);
  });

  it("session opens: reads linked number and enables bot once after webhook verified", async () => {
    const w = world();
    await runPairingAction(w.deps, "start", UNIT_A);
    const inst = w.instances.get(instanceNameForUnit(UNIT_A))!;
    inst.state = "open"; inst.owner = "5584900000000@s.whatsapp.net";
    const r = await runPairingAction(w.deps, "status", UNIT_A);
    expect(r.body.connection_status).toBe("connected");
    expect(r.body.connected_phone).toBe("5584900000000");
    expect(r.body.bot_enabled).toBe(true);
    expect(r.body.bot_auto_enabled).toBe(true);
  });

  it("bot is not enabled when webhook could not be verified", async () => {
    const w = world();
    const orig = w.deps.evo;
    w.deps.evo = async (m, p, b, s) => (p.startsWith("/webhook/set") ? { status: 500, body: null } : orig(m, p, b, s));
    await runPairingAction(w.deps, "start", UNIT_A);
    w.instances.get(instanceNameForUnit(UNIT_A))!.state = "open";
    const r = await runPairingAction(w.deps, "status", UNIT_A);
    expect(r.body.connection_status).toBe("connected");
    expect(r.body.webhook_ok).toBe(false);
    expect(r.body.bot_enabled).toBe(false);
  });

  it("reconnect after logout keeps the same instance and respects the owner's bot choice", async () => {
    const w = world();
    await runPairingAction(w.deps, "start", UNIT_A);
    const inst = w.instances.get(instanceNameForUnit(UNIT_A))!;
    inst.state = "open"; inst.owner = "5584900000000";
    await runPairingAction(w.deps, "status", UNIT_A);
    const out = await runPairingAction(w.deps, "logout", UNIT_A);
    expect(out.body.connection_status).toBe("disconnected");
    expect(out.body.bot_enabled).toBe(false);
    const again = await runPairingAction(w.deps, "start", UNIT_A);
    expect(again.body.qr).toBeTruthy();
    inst.state = "open";
    const r = await runPairingAction(w.deps, "status", UNIT_A);
    expect(r.body.connection_status).toBe("connected");
    expect(r.body.bot_enabled).toBe(false); // auto-enable happens only on the first pairing
    expect(w.instances.size).toBe(1);
  });

  it("legacy unit is never reprovisioned and keeps its robot preference", async () => {
    const w = world();
    w.settings.set(UNIT_A, { unit_id: UNIT_A, provisioning_mode: "legacy", api_url: "https://legacy", api_token: "x", instance_name: "restaurante", bot_enabled: true, connection_status: "unknown" });
    const r = await runPairingAction(w.deps, "start", UNIT_A);
    expect(r.http).toBe(409);
    expect(r.body.code).toBe("LEGACY_UNIT");
    expect(w.calls).toHaveLength(0);
    expect(w.settings.get(UNIT_A).bot_enabled).toBe(true);
    expect((await runPairingAction(w.deps, "status", UNIT_A)).body.mode).toBe("legacy");
  });

  it("unit isolation: each unit gets its own instance and cannot touch another's", async () => {
    const w = world();
    await runPairingAction(w.deps, "start", UNIT_A);
    await runPairingAction(w.deps, "start", UNIT_B);
    expect(instanceNameForUnit(UNIT_A)).not.toBe(instanceNameForUnit(UNIT_B));
    expect(w.instances.size).toBe(2);
    w.instances.get(instanceNameForUnit(UNIT_A))!.state = "open";
    expect((await runPairingAction(w.deps, "status", UNIT_B)).body.connection_status).not.toBe("connected");
    // A row pointing to another unit's instance is refused.
    w.settings.set(UNIT_B, { ...w.settings.get(UNIT_B), instance_name: instanceNameForUnit(UNIT_A) });
    const r = await runPairingAction(w.deps, "start", UNIT_B);
    expect(r.body.code).toBe("INSTANCE_MISMATCH");
  });

  it("helpers", () => {
    expect(phoneFromOwner("558499999999:12@s.whatsapp.net")).toBe("558499999999");
    expect(phoneFromOwner("abc")).toBeNull();
    expect(shouldAutoEnableBot({ provisioning_mode: "legacy" }, "open", true)).toBe(false);
  });
});

describe("QR pairing — logout regression", () => {
  async function connected() {
    const w = world();
    await runPairingAction(w.deps, "start", UNIT_A);
    const inst = w.instances.get(instanceNameForUnit(UNIT_A))!;
    inst.state = "open"; inst.owner = "5584900000000";
    await runPairingAction(w.deps, "status", UNIT_A);
    expect(w.settings.get(UNIT_A).bot_enabled).toBe(true);
    return { w, inst };
  }
  const intercept = (w: ReturnType<typeof world>, fn: (m: string, p: string) => { status: number; body: any } | null) => {
    const orig = w.deps.evo;
    w.deps.evo = async (m, p, b, s) => fn(m, p) ?? orig(m, p, b, s);
  };

  it("Evolution error on DELETE and session still open: keeps state and bot", async () => {
    const { w } = await connected();
    intercept(w, (m, p) => (m === "DELETE" ? { status: 500, body: null } : null));
    const r = await runPairingAction(w.deps, "logout", UNIT_A);
    expect(r.http).toBe(502);
    expect(r.body.code).toBe("LOGOUT_UNCONFIRMED");
    expect(r.body.error).toBeTruthy();
    expect(w.settings.get(UNIT_A).connection_status).toBe("connected");
    expect(w.settings.get(UNIT_A).bot_enabled).toBe(true);
  });

  it("timeout (DELETE and state check unreachable): keeps state and bot", async () => {
    const { w } = await connected();
    intercept(w, (m, p) => (m === "DELETE" || p.startsWith("/instance/connectionState") ? { status: 599, body: null } : null));
    const r = await runPairingAction(w.deps, "logout", UNIT_A);
    expect(r.body.success).toBe(false);
    expect(w.settings.get(UNIT_A).connection_status).toBe("connected");
    expect(w.settings.get(UNIT_A).bot_enabled).toBe(true);
  });

  it("DELETE says OK but session still open: keeps state and bot", async () => {
    const { w } = await connected();
    intercept(w, (m) => (m === "DELETE" ? { status: 200, body: {} } : null));
    const r = await runPairingAction(w.deps, "logout", UNIT_A);
    expect(r.body.code).toBe("LOGOUT_UNCONFIRMED");
    expect(w.settings.get(UNIT_A).bot_enabled).toBe(true);
  });

  it("ambiguous state answer: keeps state and bot", async () => {
    const { w } = await connected();
    intercept(w, (m, p) => (m === "DELETE" ? { status: 200, body: {} } : p.startsWith("/instance/connectionState") ? { status: 200, body: {} } : null));
    const r = await runPairingAction(w.deps, "logout", UNIT_A);
    expect(r.body.success).toBe(false);
    expect(w.settings.get(UNIT_A).connection_status).toBe("connected");
  });

  it("confirmed success: marks disconnected and turns bot off", async () => {
    const { w } = await connected();
    const r = await runPairingAction(w.deps, "logout", UNIT_A);
    expect(r.http).toBe(200);
    expect(r.body.connection_status).toBe("disconnected");
    expect(r.body.bot_enabled).toBe(false);
  });

  it("already closed session (DELETE fails, state close): idempotent success", async () => {
    const { w, inst } = await connected();
    inst.state = "close";
    intercept(w, (m) => (m === "DELETE" ? { status: 400, body: { error: "not connected" } } : null));
    const r = await runPairingAction(w.deps, "logout", UNIT_A);
    expect(r.http).toBe(200);
    expect(r.body.connection_status).toBe("disconnected");
    const again = await runPairingAction(w.deps, "logout", UNIT_A);
    expect(again.http).toBe(200);
  });

  it("legacy unit logout touches nothing", async () => {
    const w = world();
    w.settings.set(UNIT_A, { unit_id: UNIT_A, provisioning_mode: "legacy", api_url: "https://legacy", api_token: "x", instance_name: "restaurante", bot_enabled: true, connection_status: "connected" });
    const r = await runPairingAction(w.deps, "logout", UNIT_A);
    expect(r.http).toBe(409);
    expect(w.calls).toHaveLength(0);
    expect(w.settings.get(UNIT_A).bot_enabled).toBe(true);
  });
});
